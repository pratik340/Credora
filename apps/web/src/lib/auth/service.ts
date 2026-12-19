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

type LimitBucket = 'login' | 'register' | 'reset';

function enforce(
  limiter: RateLimiter,
  bucket: LimitBucket,
  key: string,
): { ok: false; error: ServiceError } | null {
  const decision = limiter.hit(bucket, key);
  return decision.allowed
    ? null
    : { ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: decision.retryAfterMs } };
}

/** Register: create an unverified user, issue a 24h email-verify token, send mail. */
export async function registerUser(
  raw: { email: string; password: string; ip: string },
  ctx: AuthCtx,
): Promise<ServiceResult> {
  const limited = enforce(ctx.limiter, 'register', raw.ip);
  if (limited) return limited;

  const parsed = registerSchema.safeParse({
    email: raw.email,
    password: raw.password,
  });
  if (!parsed.success) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Check the form and try again' } };
  }

  const existing = await ctx.db.findUserByEmail(parsed.data.email);
  if (existing) {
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
  });

  await ctx.db.recordConsent(user.id, ['TERMS', 'PRIVACY'], ctx.now);

  const verificationUrl = `${ctx.origin}/verify-email?token=${encodeURIComponent(rawToken)}`;
  await ctx.mailer.send({ kind: 'verify', to: user.email, verificationUrl });
  return { ok: true };
}

/** Consume an EMAIL_VERIFY token once, then mark the address verified. */
export async function verifyEmail(rawToken: string, ctx: AuthCtx): Promise<ServiceResult> {
  const consumed = await ctx.db.consumeToken({
    tokenHash: hashToken(rawToken),
    purpose: 'EMAIL_VERIFY',
    now: ctx.now,
  });
  if (!consumed) return { ok: false, error: { code: 'INVALID_TOKEN' } };

  await ctx.db.markEmailVerified({ userId: consumed.userId, verifiedAt: ctx.now });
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
  const limited = enforce(ctx.limiter, 'reset', raw.ip);
  if (limited) return limited;

  const parsed = emailSchema.safeParse(raw.email);
  if (!parsed.success) return { ok: true }; // same generic response for bad input

  const user = await ctx.db.findUserByEmail(parsed.data);
  if (user) {
    const rawToken = generateRawToken();
    await ctx.db.createToken({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      purpose: 'PASSWORD_RESET',
      expiresAt: new Date(ctx.now.getTime() + PASSWORD_RESET_TTL_MS),
    });
    const resetUrl = `${ctx.origin}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await ctx.mailer.send({ kind: 'reset', to: user.email, resetUrl });
  }
  return { ok: true };
}

/**
 * Reset a password: atomically consume the 1h token once, set the new hash,
 * and invalidate any other outstanding reset tokens for that user. The next
 * JWT-session check (stale-session) invalidates pre-reset sessions.
 */
export async function resetPassword(
  raw: { token: string; newPassword: string; ip: string },
  ctx: AuthCtx,
): Promise<ServiceResult> {
  const limited = enforce(ctx.limiter, 'reset', raw.ip);
  if (limited) return limited;

  const parsed = passwordSchema.safeParse(raw.newPassword);
  if (!parsed.success) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Password policy not met' } };
  }

  const tokenHash = hashToken(raw.token);
  const consumed = await ctx.db.consumeToken({
    tokenHash,
    purpose: 'PASSWORD_RESET',
    now: ctx.now,
  });
  if (!consumed) return { ok: false, error: { code: 'INVALID_TOKEN' } };

  const passwordHash = await hashPassword(parsed.data);
  await ctx.db.setUserPasswordAndVerify({
    userId: consumed.userId,
    passwordHash,
    verifiedAt: ctx.now,
  });
  await ctx.db.invalidateOtherTokens({
    userId: consumed.userId,
    purpose: 'PASSWORD_RESET',
    exceptTokenHash: tokenHash,
    now: ctx.now,
  });
  return { ok: true };
}

export type AuthorizeOk = { ok: true; userId: string; email: string };
export type AuthorizeFail = { ok: false; error: ServiceError };

/** Credentials authorize() hook — sessions only. Blocks unverified emails. */
export async function authorizeUser(
  credentials: { email?: string; password?: string },
  ctx: AuthCtx,
): Promise<AuthorizeOk | AuthorizeFail> {
  if (!credentials.email || !credentials.password) {
    return { ok: false, error: { code: 'INVALID_CREDENTIALS' } };
  }
  const limited = enforce(ctx.limiter, 'login', credentials.email);
  if (limited) return limited;

  const parsed = emailSchema.safeParse(credentials.email);
  const user = parsed.success ? await ctx.db.findUserByEmail(parsed.data) : null;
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
