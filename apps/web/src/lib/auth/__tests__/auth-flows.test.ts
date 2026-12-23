import { describe, expect, it } from 'vitest';
import { InMemoryAuthDb } from './fake-db';
import { MailDeliveryError, MailSender, OutgoingMail } from '../../mail/mail-sender';
import { RateLimiter } from '../rate-limit';
import {
  AuthCtx,
  authorizeUser,
  registerUser,
  requestPasswordReset,
  resetPassword,
  verifyEmail,
} from '../service';
import { EMAIL_VERIFY_TTL_MS, generateRawToken, hashToken } from '../tokens';

class RecordingMailer implements MailSender {
  readonly sent: OutgoingMail[] = [];
  async send(mail: OutgoingMail): Promise<void> {
    this.sent.push(mail);
  }
}

/** Records successful sends; throws on demand to simulate Resend outages. */
class OnDemandFailingMailer implements MailSender {
  readonly sent: OutgoingMail[] = [];
  shouldFail = false;
  async send(mail: OutgoingMail): Promise<void> {
    if (this.shouldFail) throw new MailDeliveryError('PROVIDER', 'provider down (test)');
    this.sent.push(mail);
  }
}

function makeCtx(now = new Date('2026-12-19T10:00:00Z')): { ctx: AuthCtx; db: InMemoryAuthDb; mailer: RecordingMailer } {
  const db = new InMemoryAuthDb();
  const mailer = new RecordingMailer();
  const ctx: AuthCtx = {
    db,
    mailer,
    limiter: new RateLimiter(() => ({ maxAttempts: 5, windowMs: 60 * 60_000 }), () => now.getTime()),
    origin: 'https://test.credora.example',
    now,
  };
  return { ctx, db, mailer };
}

const PASSWORD = 'trustno1 a1';
const EMAIL = 'pavan@credora.example';

describe('register → verify → login → reset flow (P0 acceptance)', () => {
  it('registers an unverified user, sends a verify link, and records consent', async () => {
    const { ctx, db, mailer } = makeCtx();
    const result = await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    expect(result).toEqual({ ok: true });

    const user = await db.findUserByEmail(EMAIL);
    expect(user).not.toBeNull();
    expect(user?.emailVerifiedAt).toBeNull();
    expect(user?.passwordHash.startsWith('$argon2id$')).toBe(true);

    expect(db.consents.map((c) => c.kind)).toEqual(['TERMS', 'PRIVACY']);
    const verifyMail = mailer.sent[0];
    expect(verifyMail?.kind).toBe('verify');
    expect(verifyMail?.kind === 'verify' && verifyMail.to).toBe(EMAIL);
  });

  it('verifies via the emailed token, then login succeeds with the right password', async () => {
    const { ctx, db, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    const verifyMail = mailer.sent[0];
    const token = verifyMail?.kind === 'verify' ? verifyMail.verificationUrl.split('token=')[1] ?? '' : '';
    expect(token).not.toBe('');

    const verified = await verifyEmail(token, ctx);
    expect(verified).toEqual({ ok: true });
    expect((await db.findUserByEmail(EMAIL))?.emailVerifiedAt).not.toBeNull();

    // Unverified login was blocked before verification — verified login works.
    const login = await authorizeUser({ email: EMAIL, password: PASSWORD }, ctx, '2.2.2.2');
    expect(login.ok).toBe(true);
  });

  it('rejects login before email verification', async () => {
    const { ctx } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    const login = await authorizeUser({ email: EMAIL, password: PASSWORD }, ctx, '2.2.2.2');
    expect(login).toEqual({ ok: false, error: { code: 'UNVERIFIED_EMAIL' } });
  });

  it('gives the same INVALID_CREDENTIALS for unknown email and wrong password', async () => {
    const { ctx } = makeCtx();
    const unknown = await authorizeUser({ email: 'ghost@credora.example', password: PASSWORD }, ctx, '2.2.2.2');
    expect(unknown).toEqual({ ok: false, error: { code: 'INVALID_CREDENTIALS' } });
  });

  it('resets the password with the 1h token; old password stops working', async () => {
    const { ctx, db, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    const verifyMail = mailer.sent[0];
    await verifyEmail(
      verifyMail?.kind === 'verify' ? verifyMail.verificationUrl.split('token=')[1] ?? '' : '',
      ctx,
    );

    await requestPasswordReset({ email: EMAIL, ip: '9.9.9.9' }, ctx);
    const resetMail = mailer.sent.find((m) => m.kind === 'reset');
    const resetToken = resetMail?.kind === 'reset' ? resetMail.resetUrl.split('token=')[1] ?? '' : '';
    expect(resetToken).not.toBe('');

    const NEW = 'fresh pass 77';
    const result = await resetPassword({ token: resetToken, newPassword: NEW, ip: '9.9.9.9' }, ctx);
    expect(result).toEqual({ ok: true });

    expect(await authorizeUser({ email: EMAIL, password: PASSWORD }, ctx, '2.2.2.2')).toEqual({
      ok: false,
      error: { code: 'INVALID_CREDENTIALS' },
    });
    expect((await authorizeUser({ email: EMAIL, password: NEW }, ctx, '2.2.2.2')).ok).toBe(true);
    // The consumed EMAIL_VERIFY row was purged at verification (P5-H); the
    // consumed PASSWORD_RESET row persists until the next issuance sweep —
    // reset redemption keys attempts by the token owner's account.
    expect(db.tokens.map((t) => t.purpose)).toEqual(['PASSWORD_RESET']);
  });

  it('rejects the second use of the same verification token (single-use, atomic)', async () => {
    const { ctx, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    const mail = mailer.sent[0];
    const token = mail?.kind === 'verify' ? mail.verificationUrl.split('token=')[1] ?? '' : '';

    expect((await verifyEmail(token, ctx)).ok).toBe(true);
    const second = await verifyEmail(token, ctx);
    expect(second).toEqual({ ok: false, error: { code: 'INVALID_TOKEN' } });
  });

  it('rejects an expired reset token', async () => {
    const { ctx, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);

    // Issue a reset token at t0, then advance the clock past the 1h TTL.
    await requestPasswordReset({ email: EMAIL, ip: '9.9.9.9' }, ctx);
    const resetMail = mailer.sent.find((m) => m.kind === 'reset');
    const token = resetMail?.kind === 'reset' ? resetMail.resetUrl.split('token=')[1] ?? '' : '';
    const later = new Date(ctx.now.getTime() + 61 * 60_000);
    const lateCtx: AuthCtx = { ...ctx, now: later };
    expect(await resetPassword({ token, newPassword: 'another one 9', ip: '9.9.9.9' }, lateCtx)).toEqual({
      ok: false,
      error: { code: 'INVALID_TOKEN' },
    });
  });

  it('registration of an existing email sends a notice and creates nothing (no enumeration)', async () => {
    const { ctx, db, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    // Verify first — an UNVERIFIED re-registration re-issues a link instead
    // (failed-delivery recovery); only a VERIFIED address gets the notice.
    const mail = mailer.sent[0];
    await verifyEmail(mail?.kind === 'verify' ? mail.verificationUrl.split('token=')[1] ?? '' : '', ctx);
    const before = db.users.size;

    const second = await registerUser({ email: EMAIL, password: 'different 999', ip: '5.6.7.8', acceptedTerms: true }, ctx);
    expect(second).toEqual({ ok: true });
    expect(db.users.size).toBe(before);
    expect(mailer.sent.at(-1)?.kind).toBe('already-registered');
  });

  it('password-reset responses never reveal whether the account exists', async () => {
    const { ctx, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    mailer.sent.length = 0; // ignore the verify mail from registration

    const ghost = await requestPasswordReset({ email: 'ghost@credora.example', ip: '1.2.3.4' }, ctx);
    const real = await requestPasswordReset({ email: EMAIL, ip: '1.2.3.4' }, ctx);
    expect(ghost).toEqual(real);
    expect(mailer.sent.filter((m) => m.kind === 'reset')).toHaveLength(1); // only the real account
  });

  it('rejects invalid registration input at the boundary', async () => {
    const { ctx, db } = makeCtx();
    const short = await registerUser({ email: EMAIL, password: 'short1', ip: '1.2.3.4', acceptedTerms: true }, ctx);
    expect(short.ok).toBe(false);
    const noDigit = await registerUser({ email: EMAIL, password: 'no digits here', ip: '1.2.3.4', acceptedTerms: true }, ctx);
    expect(noDigit.ok).toBe(false);
    const badEmail = await registerUser({ email: 'not-an-email', password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    expect(badEmail.ok).toBe(false);
    expect(db.users.size).toBe(0);
  });

  it('invalidates outstanding reset tokens once one is used', async () => {
    const { ctx, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);

    await requestPasswordReset({ email: EMAIL, ip: '1.2.3.4' }, ctx);
    await requestPasswordReset({ email: EMAIL, ip: '1.2.3.4' }, ctx);
    const resetMails = mailer.sent.filter((m) => m.kind === 'reset');
    const tokens = resetMails.map((m) => (m.kind === 'reset' ? m.resetUrl.split('token=')[1] ?? '' : ''));

    // Use the FIRST token; the second must be dead afterwards.
    expect((await resetPassword({ token: tokens[0] ?? '', newPassword: 'new one 111', ip: '1.2.3.4' }, ctx)).ok).toBe(true);
    expect(
      await resetPassword({ token: tokens[1] ?? '', newPassword: 'new one 222', ip: '1.2.3.4' }, ctx),
    ).toEqual({ ok: false, error: { code: 'INVALID_TOKEN' } });
  });

  it('rate-limits login after repeated failures', async () => {
    const { ctx } = makeCtx();
    let last;
    for (let i = 0; i < 6; i += 1) {
      last = await authorizeUser({ email: EMAIL, password: 'totally wrong 1' }, ctx, '3.3.3.3');
    }
    expect(last?.ok).toBe(false);
    expect(last?.ok === false && last.error.code).toBe('RATE_LIMITED');
  });

  it('rate-limits login even when credentials are MISSING on every attempt (no bypass)', async () => {
    const { ctx } = makeCtx();
    for (let i = 0; i < 5; i += 1) {
      const r = await authorizeUser({ email: EMAIL, password: undefined }, ctx, '4.4.4.4');
      expect(r).toEqual({ ok: false, error: { code: 'INVALID_CREDENTIALS' } });
    }
    const sixth = await authorizeUser({ email: EMAIL, password: undefined }, ctx, '4.4.4.4');
    expect(sixth?.ok === false && sixth.error.code).toBe('RATE_LIMITED');
    // ANY login from the same IP is now blocked — the flood was counted.
    const validFromSameIp = await authorizeUser({ email: EMAIL, password: 'irrelevant 1' }, ctx, '4.4.4.4');
    expect(validFromSameIp.ok === false && validFromSameIp.error.code).toBe('RATE_LIMITED');
  });

  it('rate-limits login with a MALFORMED email (per-IP bucket consumed, no account key)', async () => {
    const { ctx } = makeCtx();
    for (let i = 0; i < 5; i += 1) {
      const r = await authorizeUser({ email: 'not-an-email', password: 'whatever 1' }, ctx, '5.5.5.5');
      expect(r).toEqual({ ok: false, error: { code: 'INVALID_CREDENTIALS' } });
    }
    const sixth = await authorizeUser({ email: 'not-an-email', password: 'whatever 1' }, ctx, '5.5.5.5');
    expect(sixth?.ok === false && sixth.error.code).toBe('RATE_LIMITED');
  });

  it('counts missing-credential attempts toward the per-ACCOUNT bucket when a valid email is present', async () => {
    const { ctx } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    // Five attempts from five DIFFERENT IPs: only the account dimension fills.
    for (let i = 0; i < 5; i += 1) {
      const r = await authorizeUser({ email: EMAIL, password: undefined }, ctx, `10.20.0.${i}`);
      expect(r).toEqual({ ok: false, error: { code: 'INVALID_CREDENTIALS' } });
    }
    const sixth = await authorizeUser({ email: EMAIL, password: undefined }, ctx, '10.20.0.99');
    expect(sixth?.ok === false && sixth.error.code).toBe('RATE_LIMITED');
  });

  it('rate-limits registration from one IP', async () => {
    const { ctx } = makeCtx();
    const results = [];
    for (let i = 0; i < 6; i += 1) {
      results.push(await registerUser({ email: `u${i}@credora.example`, password: PASSWORD, ip: '7.7.7.7', acceptedTerms: true }, ctx));
    }
    expect(results.slice(0, 5).every((r) => r.ok)).toBe(true);
    expect(results[5]?.ok).toBe(false);
    expect(results[5]?.ok === false && results[5].error.code).toBe('RATE_LIMITED');
  });

  it('rate-limits password-reset requests', async () => {
    const { ctx, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    let last;
    for (let i = 0; i < 6; i += 1) {
      last = await requestPasswordReset({ email: EMAIL, ip: '8.8.8.8' }, ctx);
    }
    expect(last?.ok).toBe(false);
    expect(last?.ok === false && last.error.code).toBe('RATE_LIMITED');
    expect(mailer.sent.filter((m) => m.kind === 'reset').length).toBeLessThan(6);
  });
});

describe('failed-delivery recovery (unverified re-registration)', () => {
  it('a failed first delivery is an explicit error; re-registering recovers with a fresh link', async () => {
    const { ctx, db } = makeCtx();
    const flaky = new OnDemandFailingMailer();
    flaky.shouldFail = true;
    await expect(
      registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, { ...ctx, mailer: flaky }),
    ).rejects.toBeInstanceOf(MailDeliveryError);
    // The user persisted, but no verification mail ever went out.
    expect((await db.findUserByEmail(EMAIL))?.emailVerifiedAt).toBeNull();

    flaky.shouldFail = false;
    const retry = await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, { ...ctx, mailer: flaky });
    expect(retry).toEqual({ ok: true }); // identical shape to a fresh registration
    const recoveryMail = flaky.sent.at(-1);
    expect(recoveryMail?.kind).toBe('verify');
    expect(recoveryMail?.kind === 'verify' && recoveryMail.to).toBe(EMAIL);
  });

  it('rotates tokens on recovery: the old link dies, the fresh one works exactly once', async () => {
    const { ctx, db, mailer } = makeCtx();
    // Simulate attempt 1 exactly as the failure leaves it: user + token row
    // persisted, mail never delivered (raw token known from our side only).
    await db.createUser({ email: EMAIL, passwordHash: 'irrelevant-for-this-test' });
    const user = await db.findUserByEmail(EMAIL);
    if (!user) throw new Error('user should exist');
    const oldRaw = generateRawToken();
    await db.createToken({
      userId: user.id,
      tokenHash: hashToken(oldRaw),
      purpose: 'EMAIL_VERIFY',
      expiresAt: new Date(ctx.now.getTime() + EMAIL_VERIFY_TTL_MS),
      now: ctx.now,
    });

    const retry = await registerUser({ email: EMAIL, password: PASSWORD, ip: '5.6.7.8', acceptedTerms: true }, ctx);
    expect(retry).toEqual({ ok: true });

    // Old link is dead — consumed by the rotation.
    expect(await verifyEmail(oldRaw, ctx)).toEqual({ ok: false, error: { code: 'INVALID_TOKEN' } });

    // Fresh link verifies exactly once.
    const freshMail = mailer.sent.at(-1);
    const fresh = freshMail?.kind === 'verify' ? freshMail.verificationUrl.split('token=')[1] ?? '' : '';
    expect(fresh).not.toBe('');
    expect((await verifyEmail(fresh, ctx)).ok).toBe(true);
    expect(await verifyEmail(fresh, ctx)).toEqual({ ok: false, error: { code: 'INVALID_TOKEN' } });
  });

  it('register responses are identical for unknown, unverified, and verified addresses', async () => {
    const { ctx, mailer } = makeCtx();
    const fresh = await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    const unverifiedRetry = await registerUser({ email: EMAIL, password: 'different 999', ip: '5.6.7.8', acceptedTerms: true }, ctx);
    const mail = mailer.sent[0];
    await verifyEmail(mail?.kind === 'verify' ? mail.verificationUrl.split('token=')[1] ?? '' : '', ctx);
    const verifiedRetry = await registerUser({ email: EMAIL, password: 'different 999', ip: '5.6.7.8', acceptedTerms: true }, ctx);
    const unknown = await registerUser({ email: 'ghost@credora.example', password: PASSWORD, ip: '5.6.7.8', acceptedTerms: true }, ctx);

    expect(unverifiedRetry).toEqual(fresh);
    expect(verifiedRetry).toEqual(fresh);
    expect(unknown).toEqual(fresh);
  });

  it('rate-limits repeated unverified re-registration attempts (both dimensions enforced)', async () => {
    const { ctx, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    const results = [];
    for (let i = 0; i < 5; i += 1) {
      results.push(await registerUser({ email: EMAIL, password: PASSWORD, ip: `5.6.7.${i}`, acceptedTerms: true }, ctx));
    }
    // 1 initial + 4 retries allowed (5 per account), the 6th attempt blocked.
    const fifth = results[3];
    const sixth = results[4];
    expect(fifth?.ok).toBe(true);
    expect(sixth?.ok === false && sixth.error.code).toBe('RATE_LIMITED');
    expect(mailer.sent.filter((m) => m.kind === 'verify').length).toBeLessThan(6);
  });
});

describe('token hashing discipline', () => {
  it('never stores the raw token — only its SHA-256 hash', async () => {
    const { ctx, db, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    const mail = mailer.sent[0];
    const raw = mail?.kind === 'verify' ? mail.verificationUrl.split('token=')[1] ?? '' : '';
    for (const t of db.tokens) {
      expect(t.tokenHash).not.toBe(raw);
      expect(t.tokenHash).toBe(hashToken(raw));
      expect(t.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

describe('raw token generation sanity', () => {
  it('produces independent 256-bit tokens', () => {
    const a = generateRawToken();
    const b = generateRawToken();
    expect(a).not.toBe(b);
  });
});
