import type { AuthDb } from './auth-db';
import type { MailSender } from '../mail/mail-sender';
import type { RateLimiter } from './rate-limit';
import { hashPassword, verifyPassword, fakeVerifyForTiming } from './password';
import { registerSchema, emailSchema, passwordSchema } from '../../schemas/auth';
import { EMAIL_VERIFY_TTL_MS, PASSWORD_RESET_TTL_MS, generateRawToken, hashToken } from './tokens';

/**
 * Application-owned auth flows (blueprint rev 3): registration, email
 * verification, password reset. NextAuth handles sessions only.
 * Every flow is a plain function of explicit dependencies — no hidden I/O.
 */

export interface AuthCtx {
  db: AuthDb;
  mailer: MailSender;
  limiter: RateLimiter;
  /** App origin, e.g. http://localhost:3000 in dev. */
  origin: string;
  now: Date;
}

/** Discriminated, generic-on-purpose results — no detail that aids enumeration. */
export type ServiceResult = { ok: true } | { ok: false; error: ServiceError };

export type ServiceError =
  | { code: 'RATE_LIMITED'; retryAfterMs: number }
  | { code: 'INVALID_INPUT'; message: string }
  | { code: 'INVALID_TOKEN' }
  | { code: 'UNVERIFIED_EMAIL' }
  | { code: 'INVALID_CREDENTIALS' };

type LimitBucket = 'login' | 'register' | 'reset' | 'resetComplete';

/** The two rate-limit dimensions every flow enforces (review fix 3). */
function limitKey(dimension: 'ip' | 'account', value: string): string {
  return `${dimension}:${value}`;
}

function enforce(limiter: RateLimiter, bucket: LimitBucket, key: string): { ok: false; error: ServiceError } | null {
  const decision = limiter.hit(bucket, key);
  return decision.allowed
    ? null
    : { ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: decision.retryAfterMs } };
}

/**
 * Enforce BOTH per-IP and per-account caps on a flow. Every flow calls this
 * with both dimensions — no flow is IP-only or account-only. An input that
 * never parses to an account (e.g. a malformed email) legitimately cannot be
 * account-keyed; the per-IP cap still applies and no DB write happens.
 */
function enforceBoth(
  limiter: RateLimiter,
  bucket: LimitBucket,
  ip: string,
  account: string | null,
): { ok: false; error: ServiceError } | null {
  const ipResult = enforce(limiter, bucket, limitKey('ip', ip));
  if (ipResult) return ipResult;
  if (account !== null) {
    const accountResult = enforce(limiter, bucket, limitKey('account', account));
    if (accountResult) return accountResult;
  }
  return null;
}

/**
 * registerUser return-path map (P5-H timing equalization). Every path after
 * the rate-limit check:
 *
 * 1. RATE_LIMITED — refused before any lookup, identically for registered and
 *    unregistered addresses; carries no registration signal, nothing to equalize.
 * 2. UNVERIFIED re-issue (failed-delivery recovery) — real work (token
 *    rotation + verify mail) is kept; fakeVerifyForTiming() covers the
 *    argon2id gap this path otherwise skips.
 * 3. VERIFIED exists (notice mail) — fakeVerifyForTiming() then the notice.
 * 4. Fresh registration — hashPassword() itself sets the timing baseline.
 *
 * Paths 2–4 are what an enumeration probe compares; each now spends
 * comparable argon2id time. Response shapes, error codes, and rate-limit
 * semantics are unchanged (INVALID_INPUT fires before the rate-limit check
 * and never touches the database, so it needs no equalizer).
 */
/** Register: create an unverified user, issue a 24h email-verify token, send mail. */
export async function registerUser(
  raw: { email: string; password: string; ip: string; acceptedTerms: boolean },
  ctx: AuthCtx,
): Promise<ServiceResult> {
  const parsed = registerSchema.safeParse({
    email: raw.email,
    password: raw.password,
    acceptedTerms: raw.acceptedTerms,
  });
  if (!parsed.success) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Check the form and try again' } };
  }

  const limited = enforceBoth(ctx.limiter, 'register', raw.ip, parsed.data.email.toLowerCase());
  if (limited) return limited;

  const existing = await ctx.db.findUserByEmail(parsed.data.email);
  if (existing) {
    // Every found-email response must spend comparable argon2id time to the
    // fresh-registration path below — otherwise response timing alone reveals
    // which addresses are registered. Runs exactly once per exists-path
    // return; the unverified re-issue branch keeps its real work on top.
    await fakeVerifyForTiming();
    if (existing.emailVerifiedAt === null) {
      // Failed-delivery recovery (review fix): the first attempt may have
      // persisted this user and then failed to send the link. Re-registering
      // an UNVERIFIED address re-issues a fresh verification link and
      // consumes every older one (rotateVerificationToken) — the recovery
      // path can never be used to verify without receiving the mail. Response
      // shape stays identical to a fresh registration (no enumeration).
      const rawToken = generateRawToken();
      await ctx.db.rotateVerificationToken({
        userId: existing.id,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(ctx.now.getTime() + EMAIL_VERIFY_TTL_MS),
        now: ctx.now,
      });
      const verificationUrl = `${ctx.origin}/verify-email?token=${encodeURIComponent(rawToken)}`;
      await ctx.mailer.send({ kind: 'verify', to: existing.email, verificationUrl });
      return { ok: true };
    }
    // No account enumeration: identical success shape, notice mail instead.
    await ctx.mailer.send({ kind: 'already-registered', to: parsed.data.email });
    return { ok: true };
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const user = await ctx.db.createUser({ email: parsed.data.email, passwordHash });

  const rawToken = generateRawToken();
  await ctx.db.createToken({
    userId: user.id,
    tokenHash: hashToken(rawToken),
    purpose: 'EMAIL_VERIFY',
    expiresAt: new Date(ctx.now.getTime() + EMAIL_VERIFY_TTL_MS),
    now: ctx.now,
  });

  await ctx.db.recordConsent(user.id, registrationConsents(), ctx.now);

  const verificationUrl = `${ctx.origin}/verify-email?token=${encodeURIComponent(rawToken)}`;
  await ctx.mailer.send({ kind: 'verify', to: user.email, verificationUrl });
  return { ok: true };
}

/**
 * Record the registration consent trail. Called by registerUser ONLY after
 * the schema has enforced `acceptedTerms: true` — the notice is presented on
 * the registration form (with links to /privacy and /terms) and consent is
 * recorded only when the user actively agreed (P5: no consent without notice
 * and affirmative action). Kept as a named function so the contract has one
 * searchable home.
 */
function registrationConsents(): string[] {
  return ['TERMS', 'PRIVACY'];
}

/**
 * Consume an EMAIL_VERIFY token once and mark the address verified — one
 * database transaction inside the db adapter (review fix 1): if marking
 * verified fails, the consumption rolls back with it.
 */
export async function verifyEmail(rawToken: string, ctx: AuthCtx): Promise<ServiceResult> {
  const verified = await ctx.db.verifyEmailAtomically({
    tokenHash: hashToken(rawToken),
    now: ctx.now,
  });
  if (!verified) return { ok: false, error: { code: 'INVALID_TOKEN' } };
  return { ok: true };
}

/**
 * Request a password reset. The response is identical whether or not the
 * email exists — no account enumeration (blueprint security posture).
 */
export async function requestPasswordReset(
  raw: { email: string; ip: string },
  ctx: AuthCtx,
): Promise<ServiceResult> {
  const parsed = emailSchema.safeParse(raw.email);

  const limited = enforceBoth(ctx.limiter, 'reset', raw.ip, parsed.success ? parsed.data.toLowerCase() : null);
  if (limited) return limited;

  if (!parsed.success) return { ok: true }; // same generic response for bad input

  const user = await ctx.db.findUserByEmail(parsed.data);
  if (user) {
    const rawToken = generateRawToken();
    await ctx.db.createToken({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      purpose: 'PASSWORD_RESET',
      expiresAt: new Date(ctx.now.getTime() + PASSWORD_RESET_TTL_MS),
      now: ctx.now,
    });
    const resetUrl = `${ctx.origin}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await ctx.mailer.send({ kind: 'reset', to: user.email, resetUrl });
  }
  return { ok: true };
}

/**
 * Reset a password: hash first, then ONE transaction consumes the 1h token,
 * sets the new hash, bumps the user's sessionVersion (invalidating pre-reset
 * JWT sessions), and consumes every other outstanding reset token (review
 * fixes 2 and 4).
 */
export async function resetPassword(
  raw: { token: string; newPassword: string; ip: string },
  ctx: AuthCtx,
): Promise<ServiceResult> {
  const parsed = passwordSchema.safeParse(raw.newPassword);
  if (!parsed.success) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Password policy not met' } };
  }

  const tokenHash = hashToken(raw.token);
  // Account-keyed limit for this flow: the token owner's email. Redemption
  // consumes its OWN budget (resetComplete: 5/15min), deliberately separate
  // from the issuance cap — unauthenticated request spam can exhaust the
  // issuance budget but can never block the legitimate token holder from
  // completing their reset. Garbage tokens (no owner) fall back to a
  // per-token key; the IP dimension still applies to them.
  const owner = await ctx.db.findTokenOwner(tokenHash);
  const limited = enforceBoth(ctx.limiter, 'resetComplete', raw.ip, owner?.email ?? `token:${tokenHash}`);
  if (limited) return limited;

  const passwordHash = await hashPassword(parsed.data);
  const reset = await ctx.db.resetPasswordAtomically({ tokenHash, passwordHash, now: ctx.now });
  if (!reset) return { ok: false, error: { code: 'INVALID_TOKEN' } };
  return { ok: true };
}

export type AuthorizeOk = { ok: true; userId: string; email: string };
export type AuthorizeFail = { ok: false; error: ServiceError };

/** Credentials authorize() hook — sessions only. Blocks unverified emails. */
export async function authorizeUser(
  credentials: { email?: string; password?: string },
  ctx: AuthCtx,
  ip: string,
): Promise<AuthorizeOk | AuthorizeFail> {
  // Every attempt consumes the per-IP bucket BEFORE any early return —
  // including attempts with missing or malformed credentials, which must not
  // bypass limiting (Pavan re-review fix 1). The per-account bucket applies
  // whenever a valid normalized email is available.
  const parsedEmail = credentials.email ? emailSchema.safeParse(credentials.email) : null;
  const limited = enforceBoth(
    ctx.limiter,
    'login',
    ip,
    parsedEmail?.success ? parsedEmail.data.toLowerCase() : null,
  );
  if (limited) return limited;

  if (!credentials.email || !credentials.password) {
    return { ok: false, error: { code: 'INVALID_CREDENTIALS' } };
  }
  const parsed = parsedEmail; // already computed above
  const user = parsed?.success ? await ctx.db.findUserByEmail(parsed.data) : null;
  if (!user) {
    await fakeVerifyForTiming(); // equalize timing with the found-user path
    return { ok: false, error: { code: 'INVALID_CREDENTIALS' } };
  }

  const valid = await verifyPassword(user.passwordHash, credentials.password);
  if (!valid) return { ok: false, error: { code: 'INVALID_CREDENTIALS' } };
  if (user.emailVerifiedAt === null) {
    return { ok: false, error: { code: 'UNVERIFIED_EMAIL' } };
  }
  return { ok: true, userId: user.id, email: user.email };
}
