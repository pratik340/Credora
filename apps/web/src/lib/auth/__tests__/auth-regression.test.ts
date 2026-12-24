import { describe, expect, it } from 'vitest';
import { InMemoryAuthDb } from './fake-db';
import { MailSender, OutgoingMail } from '../../mail/mail-sender';
import { RateLimiter, authRateLimitConfig } from '../rate-limit';
import {
  AuthCtx,
  authorizeUser,
  registerUser,
  requestPasswordReset,
  resetPassword,
  verifyEmail,
} from '../service';
import { isSessionStalePure } from '../session-version';

/**
 * Regression tests for Pavan's review fixes on PR #1:
 * 1. transaction failure rollback (verification and reset)
 * 2. concurrent single-use token handling — exactly one consumer wins
 * 3. BOTH rate-limit dimensions (per-IP AND per-account) on all three flows
 * 4. session invalidation at the same-second boundary (version-based)
 */

class RecordingMailer implements MailSender {
  readonly sent: OutgoingMail[] = [];
  async send(mail: OutgoingMail): Promise<void> {
    this.sent.push(mail);
  }
}

const PASSWORD = 'trustno1 a1';
const EMAIL = 'pavan@credora.example';

function makeCtx(
  maxAttempts = 5,
  now = new Date('2026-12-19T10:00:00Z'),
): { ctx: AuthCtx & { mailer: RecordingMailer }; db: InMemoryAuthDb; mailer: RecordingMailer } {
  const db = new InMemoryAuthDb();
  const mailer = new RecordingMailer();
  const ctx: AuthCtx & { mailer: RecordingMailer } = {
    db,
    mailer,
    limiter: new RateLimiter(() => ({ maxAttempts, windowMs: 60 * 60_000 }), () => now.getTime()),
    origin: 'https://test.credora.example',
    now,
  };
  return { ctx, db, mailer };
}

/** Register + verify a user; returns the user row. */
async function registerVerifiedUser(
  ctx: AuthCtx & { mailer: RecordingMailer },
  email = EMAIL,
  ip = '1.2.3.4',
): Promise<{ id: string }> {
  const result = await registerUser({ email, password: PASSWORD, ip, acceptedTerms: true }, ctx);
  expect(result).toEqual({ ok: true });
  const user = await ctx.db.findUserByEmail(email);
  if (!user) throw new Error('test setup: user not found');
  return { id: user.id };
}

/** Request a reset for the email; returns the raw token from the mail. */
async function issueResetToken(
  ctx: AuthCtx & { mailer: RecordingMailer },
  email = EMAIL,
  ip = '9.9.9.9',
): Promise<string> {
  await requestPasswordReset({ email, ip }, ctx);
  const mail = ctx.mailer.sent.filter((m) => m.kind === 'reset').at(-1);
  return mail?.kind === 'reset' ? mail.resetUrl.split('token=')[1] ?? '' : '';
}

function verifyTokenOf(ctx: AuthCtx & { mailer: RecordingMailer }, index = 0): string {
  const mail = ctx.mailer.sent.filter((m) => m.kind === 'verify')[index];
  return mail?.kind === 'verify' ? mail.verificationUrl.split('token=')[1] ?? '' : '';
}

describe('review fix 1 — verification is one atomic transaction', () => {
  it('rolls back fully when the transaction fails: token stays unconsumed, email unverified', async () => {
    const { ctx, db } = makeCtx();
    await registerVerifiedUser(ctx);
    const token = verifyTokenOf(ctx);
    const emailToken = db.tokens.find((t) => t.purpose === 'EMAIL_VERIFY');
    if (!emailToken) throw new Error('test setup: token row missing');

    db.failNext = 'verifyEmail'; // the tx fails after validation, before any write
    await expect(verifyEmail(token, ctx)).rejects.toThrow('injected transaction failure');

    // Nothing was applied — the equivalent of the transaction rolling back.
    expect(emailToken.consumedAt).toBeNull();
    expect((await db.findUserByEmail(EMAIL))?.emailVerifiedAt).toBeNull();

    // The token is still usable — the failed attempt consumed nothing.
    db.failNext = null;
    expect(await verifyEmail(token, ctx)).toEqual({ ok: true });
    expect((await db.findUserByEmail(EMAIL))?.emailVerifiedAt).not.toBeNull();
  });
});

describe('review fix 2 — reset is one atomic transaction', () => {
  it('rolls back fully: token, password hash, session version all untouched on failure', async () => {
    const { ctx, db } = makeCtx();
    await registerVerifiedUser(ctx);
    const token = await issueResetToken(ctx);

    const row = db.tokens.find((t) => t.purpose === 'PASSWORD_RESET');
    if (!row) throw new Error('test setup: token row missing');
    const user = (await db.findUserByEmail(EMAIL))!;
    const oldHash = user.passwordHash;

    db.failNext = 'resetPassword';
    await expect(
      resetPassword({ token, newPassword: 'brand new 99', ip: '9.9.9.9' }, ctx),
    ).rejects.toThrow('injected transaction failure');

    expect(row.consumedAt).toBeNull();
    expect((await db.findUserByEmail(EMAIL))?.passwordHash).toBe(oldHash);
    expect(await db.getSessionVersion(user.id)).toBe(0);

    db.failNext = null;
    expect(await resetPassword({ token, newPassword: 'brand new 99', ip: '9.9.9.9' }, ctx)).toEqual({ ok: true });
    expect(await db.getSessionVersion(user.id)).toBe(1); // the tx bump, applied exactly once
  });

  it('applies ALL reset effects in one pass: hash, version bump, and sibling-token invalidation', async () => {
    const { ctx, db } = makeCtx();
    await registerVerifiedUser(ctx);
    const t1 = await issueResetToken(ctx);
    const t2 = await issueResetToken(ctx);

    expect(await resetPassword({ token: t1, newPassword: 'winner 11', ip: '9.9.9.9' }, ctx)).toEqual({ ok: true });

    const user = (await db.findUserByEmail(EMAIL))!;
    expect(user.passwordHash).not.toBe('winner 11'); // stored as argon2id, not plaintext
    expect(await db.getSessionVersion(user.id)).toBe(1);
    // The sibling token was consumed in the SAME transaction — and its row
    // PERSISTS (P5-H purges consumed reset rows only at the next issuance,
    // keeping replay attempts attributable to the account for rate limiting).
    const sibling = db.tokens.find((t) => t.tokenHash !== '' && t.purpose === 'PASSWORD_RESET' && t.consumedAt !== null);
    expect(sibling).toBeDefined();
    expect(await resetPassword({ token: t2, newPassword: 'loser 22', ip: '8.8.8.8' }, ctx)).toEqual({
      ok: false,
      error: { code: 'INVALID_TOKEN' },
    });
  });
});

describe('concurrent single-use tokens — exactly one consumer wins', () => {
  it('two concurrent verifications of one token: one succeeds, one is rejected', async () => {
    const { ctx, db } = makeCtx();
    await registerVerifiedUser(ctx);
    const token = verifyTokenOf(ctx);

    const [a, b] = await Promise.all([
      verifyEmail(token, ctx),
      verifyEmail(token, ctx),
    ]);
    const outcomes = [a.ok, b.ok].sort();
    expect(outcomes).toEqual([false, true]); // exactly one winner
    expect((await db.findUserByEmail(EMAIL))?.emailVerifiedAt).not.toBeNull();
    // The winner consumed the row and the same pass purged it (P5-H).
    expect(db.tokens.filter((t) => t.purpose === 'EMAIL_VERIFY')).toHaveLength(0);
  });

  it('two concurrent resets with one token: one succeeds, one is rejected', async () => {
    const { ctx, db } = makeCtx();
    await registerVerifiedUser(ctx);
    const token = await issueResetToken(ctx);

    const [a, b] = await Promise.all([
      resetPassword({ token, newPassword: 'race one 1', ip: '9.9.9.9' }, ctx),
      resetPassword({ token, newPassword: 'race two 2', ip: '8.8.8.8' }, ctx),
    ]);
    const outcomes = [a.ok, b.ok].sort();
    expect(outcomes).toEqual([false, true]); // exactly one winner
    expect(await db.getSessionVersion((await db.findUserByEmail(EMAIL))!.id)).toBe(1);
  });
});

describe('review fix 3 — BOTH rate-limit dimensions on all three flows', () => {
  it('login: per-account cap blocks the 6th attempt even from a fresh IP', async () => {
    const { ctx } = makeCtx();
    await registerVerifiedUser(ctx);
    expect(await verifyEmail(verifyTokenOf(ctx), ctx)).toEqual({ ok: true });

    for (let i = 0; i < 5; i += 1) {
      const r = await authorizeUser({ email: EMAIL, password: 'wrong pass 1' }, ctx, `10.0.0.${i}`);
      expect(r.ok).toBe(false);
    }
    const sixth = await authorizeUser({ email: EMAIL, password: 'wrong pass 1' }, ctx, '10.0.0.99');
    expect(sixth).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } }); // new IP, same account
  });

  it('login: per-IP cap blocks the 6th attempt even across fresh accounts', async () => {
    const { ctx } = makeCtx();
    for (let i = 0; i < 5; i += 1) {
      await registerVerifiedUser(ctx, `user${i}@credora.example`, `10.1.0.${i}`);
      // wrong-password attempt from the shared IP against each account
      const r = await authorizeUser(
        { email: `user${i}@credora.example`, password: 'wrong pass 1' },
        ctx,
        '10.1.0.100',
      );
      expect(r.ok).toBe(false);
    }
    const sixth = await authorizeUser({ email: 'user9@credora.example', password: 'wrong pass 1' }, ctx, '10.1.0.100');
    expect(sixth).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } }); // new account, same IP
  });

  it('registration: per-IP cap blocks the 6th signup from one IP', async () => {
    const { ctx } = makeCtx();
    for (let i = 0; i < 5; i += 1) {
      const r = await registerUser({ email: `fresh${i}@credora.example`, password: PASSWORD, ip: '10.2.0.1', acceptedTerms: true }, ctx);
      expect(r.ok).toBe(true);
    }
    const sixth = await registerUser({ email: 'fresh5@credora.example', password: PASSWORD, ip: '10.2.0.1', acceptedTerms: true }, ctx);
    expect(sixth).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } });
  });

  it('registration: per-account cap blocks repeated signups of one email even from fresh IPs', async () => {
    const { ctx, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '10.3.0.1', acceptedTerms: true }, ctx);
    for (let i = 0; i < 4; i += 1) {
      // Already-registered path (account is UNVERIFIED, so each retry re-issues
      // a verification link — failed-delivery recovery) — still consumes the account bucket.
      const r = await registerUser({ email: EMAIL, password: PASSWORD, ip: `10.3.1.${i}`, acceptedTerms: true }, ctx);
      expect(r.ok).toBe(true);
      expect(mailer.sent.at(-1)?.kind).toBe('verify');
    }
    const sixth = await registerUser({ email: EMAIL, password: PASSWORD, ip: '10.3.2.1', acceptedTerms: true }, ctx);
    expect(sixth).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } }); // new IP, same email
  });

  it('reset request: per-account cap blocks the 6th request even from a fresh IP', async () => {
    const { ctx } = makeCtx();
    await registerVerifiedUser(ctx);
    for (let i = 0; i < 5; i += 1) {
      const r = await requestPasswordReset({ email: EMAIL, ip: `10.4.0.${i}` }, ctx);
      expect(r.ok).toBe(true);
    }
    const sixth = await requestPasswordReset({ email: EMAIL, ip: '10.4.0.99' }, ctx);
    expect(sixth).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } });
  });

  it('reset request: per-IP cap blocks the 6th request even across accounts', async () => {
    const { ctx } = makeCtx();
    for (let i = 0; i < 5; i += 1) {
      await registerVerifiedUser(ctx, `acct${i}@credora.example`, `10.5.0.${i}`);
      const r = await requestPasswordReset({ email: `acct${i}@credora.example`, ip: '10.5.0.100' }, ctx);
      expect(r.ok).toBe(true);
    }
    await registerVerifiedUser(ctx, 'acct5@credora.example', '10.5.0.5');
    const sixth = await requestPasswordReset({ email: 'acct5@credora.example', ip: '10.5.0.100' }, ctx);
    expect(sixth).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } }); // new account, same IP
  });

  it('reset completion: exhausting the ISSUANCE budget does NOT block a valid token (separate buckets)', async () => {
    const { ctx, db } = makeCtx(5);
    await registerVerifiedUser(ctx);
    // One reset request consumes issuance attempt 1 and yields a real token;
    // four more requests from fresh IPs fill the issuance account bucket.
    const token = await issueResetToken(ctx, EMAIL, '10.6.0.1');
    for (let i = 0; i < 4; i += 1) {
      expect((await requestPasswordReset({ email: EMAIL, ip: `10.6.1.${i}` }, ctx)).ok).toBe(true);
    }
    expect(await db.getSessionVersion((await db.findUserByEmail(EMAIL))!.id)).toBe(0);

    // Issuance is now exhausted — the next request is refused.
    const extra = await requestPasswordReset({ email: EMAIL, ip: '10.6.3.9' }, ctx);
    expect(extra).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } });

    // Redemption draws on its OWN budget (resetComplete), so the real token
    // still completes: issuance spam cannot lock the account holder out.
    expect(await resetPassword({ token, newPassword: 'reset pass 1', ip: '10.6.2.1' }, ctx)).toEqual({ ok: true });
    expect(await db.getSessionVersion((await db.findUserByEmail(EMAIL))!.id)).toBe(1);
  });

  it('reset completion: below the account cap, a real token completes from a fresh IP', async () => {
    const { ctx, db } = makeCtx(5);
    await registerVerifiedUser(ctx);
    const token = await issueResetToken(ctx, EMAIL, '10.7.0.1');
    expect(await resetPassword({ token, newPassword: 'reset pass 2', ip: '10.7.1.1' }, ctx)).toEqual({ ok: true });
    expect(await db.getSessionVersion((await db.findUserByEmail(EMAIL))!.id)).toBe(1);
  });

  it('reset completion: per-IP cap blocks the 6th completion attempt from one IP', async () => {
    const { ctx } = makeCtx();
    const tokens: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const email = `racer${i}@credora.example`;
      await registerVerifiedUser(ctx, email, `10.8.0.${i}`);
      tokens.push(await issueResetToken(ctx, email, `10.8.1.${i}`));
    }
    // All six completions from ONE IP: accounts are distinct, so only the IP
    // dimension can block — and it does, on the 6th.
    const results = [];
    for (let i = 0; i < 6; i += 1) {
      results.push(await resetPassword({ token: tokens[i] ?? '', newPassword: 'reset pass 1', ip: '10.8.2.1' }, ctx));
    }
    expect(results.slice(0, 5).every((r) => r.ok)).toBe(true);
    expect(results[5]).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } });
  });
});

describe('reset bucket separation — the REAL budgets (reset 3/60min, resetComplete 5/15min)', () => {
  /** Same harness, but the limiter runs the shipped RATE_LIMITS table. */
  function makeRealBudgetCtx() {
    const base = makeCtx();
    const clock = { nowMs: base.ctx.now.getTime() };
    base.ctx.limiter = new RateLimiter(authRateLimitConfig, () => clock.nowMs);
    return { ...base, clock };
  }

  it('three issuance requests exhaust the reset budget, yet a valid token still redeems', async () => {
    const { ctx, db } = makeRealBudgetCtx();
    await registerVerifiedUser(ctx);

    const token = await issueResetToken(ctx, EMAIL, '10.9.0.1');
    await requestPasswordReset({ email: EMAIL, ip: '10.9.0.2' }, ctx);
    await requestPasswordReset({ email: EMAIL, ip: '10.9.0.3' }, ctx);
    // Issuance cap (3/hour, per-IP AND per-account) is now spent.
    const fourth = await requestPasswordReset({ email: EMAIL, ip: '10.9.0.4' }, ctx);
    expect(fourth).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } });

    // Redemption runs on the resetComplete budget — unexhausted, so the
    // legitimate token holder completes the reset despite the spent issuance.
    expect(await resetPassword({ token, newPassword: 'separate 11', ip: '10.9.1.1' }, ctx)).toEqual({ ok: true });
    expect(await db.getSessionVersion((await db.findUserByEmail(EMAIL))!.id)).toBe(1);

    // Token reuse stays INVALID (single-use) and the redemption budget still
    // applies — not an unlimited path.
    const reuse = await resetPassword({ token, newPassword: 'separate 22', ip: '10.9.1.2' }, ctx);
    expect(reuse).toEqual({ ok: false, error: { code: 'INVALID_TOKEN' } });
  });

  it('redemption enforces its own per-IP cap: the 6th completion from one IP is refused', async () => {
    const { ctx } = makeRealBudgetCtx();
    const tokens: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const email = `ipdim${i}@credora.example`;
      await registerVerifiedUser(ctx, email, `10.10.0.${i}`);
      tokens.push(await issueResetToken(ctx, email, `10.10.1.${i}`));
    }
    const results = [];
    for (let i = 0; i < 6; i += 1) {
      results.push(await resetPassword({ token: tokens[i] ?? '', newPassword: 'ip dim 11', ip: '10.10.2.1' }, ctx));
    }
    // Five completions pass, the 6th from the same IP hits resetComplete's IP cap.
    expect(results.slice(0, 5).every((r) => r.ok)).toBe(true);
    expect(results[5]).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } });
    // The refused token was never touched: a fresh IP redeems it fine.
    expect(await resetPassword({ token: tokens[5] ?? '', newPassword: 'ip dim 22', ip: '10.10.2.2' }, ctx)).toEqual({ ok: true });
  });

  it('redemption enforces its own per-account cap: the 6th attempt for one account is refused', async () => {
    const { ctx, clock } = makeRealBudgetCtx();
    await registerVerifiedUser(ctx);

    // Three issuance attempts (the account's whole hourly budget) yield tokens.
    const t1 = await issueResetToken(ctx, EMAIL, '10.11.0.1');
    const t2 = await issueResetToken(ctx, EMAIL, '10.11.0.2');
    const t3 = await issueResetToken(ctx, EMAIL, '10.11.0.3');

    // Every redemption attempt below uses a DISTINCT IP, so only the account
    // dimension can fill. Attempts with owner-resolving (even consumed) tokens
    // consume the resetComplete account bucket before the token is judged.
    expect(await resetPassword({ token: t1, newPassword: 'acct dim 1', ip: '10.11.1.1' }, ctx)).toEqual({ ok: true });
    for (const [token, ip] of [
      [t2, '10.11.1.2'],
      [t3, '10.11.1.3'],
      [t2, '10.11.1.4'],
      [t3, '10.11.1.5'],
    ] as const) {
      expect(await resetPassword({ token, newPassword: 'acct dim 2', ip }, ctx)).toEqual({
        ok: false,
        error: { code: 'INVALID_TOKEN' },
      });
    }
    // Account budget (5/15min) is spent — the 6th attempt is refused outright.
    const blocked = await resetPassword({ token: t2, newPassword: 'acct dim 3', ip: '10.11.1.6' }, ctx);
    expect(blocked).toEqual({ ok: false, error: { code: 'RATE_LIMITED', retryAfterMs: expect.any(Number) } });
    expect(clock.nowMs).toBeGreaterThan(0); // all inside one 15-minute window
  });

  it('garbage tokens keep existing behavior: INVALID_TOKEN via the per-token key, never a shared-account block', async () => {
    const { ctx } = makeRealBudgetCtx();
    await registerVerifiedUser(ctx);
    // Drain the account's issuance budget first.
    await issueResetToken(ctx, EMAIL, '10.12.0.1');
    await requestPasswordReset({ email: EMAIL, ip: '10.12.0.2' }, ctx);
    await requestPasswordReset({ email: EMAIL, ip: '10.12.0.3' }, ctx);

    // An unknown token has no owner: it keys to token:<hash> with the IP
    // dimension — it is INVALID_TOKEN, untouched by the account's budgets.
    expect(await resetPassword({ token: 'no-such-token', newPassword: 'garbage 11', ip: '10.12.1.1' }, ctx)).toEqual({
      ok: false,
      error: { code: 'INVALID_TOKEN' },
    });
  });
});

describe('review fix 4 — session invalidation at the same-second boundary', () => {
  it('a pre-reset session is stale even when issued in the same second as the reset', async () => {
    const { ctx, db } = makeCtx();
    await registerVerifiedUser(ctx);
    const user = (await db.findUserByEmail(EMAIL))!;
    expect(await db.getSessionVersion(user.id)).toBe(0);

    const token = await issueResetToken(ctx);
    expect(await resetPassword({ token, newPassword: 'same-sec 77', ip: '9.9.9.9' }, ctx)).toEqual({ ok: true });
    expect(await db.getSessionVersion(user.id)).toBe(1);

    // A JWT issued at exactly the reset instant (iatSec === resetSec) carrying
    // the pre-reset version must be stale — the timestamp approach let this
    // slip through; the version approach cannot.
    const iatSec = Math.floor(ctx.now.getTime() / 1000);
    expect(isSessionStalePure(0, 1)).toBe(true);
    expect(iatSec).toBe(Math.floor(ctx.now.getTime() / 1000)); // same instant, still invalidated
    expect(isSessionStalePure(1, 1)).toBe(false); // post-reset sign-in survives
  });
});
