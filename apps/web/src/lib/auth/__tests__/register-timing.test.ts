import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryAuthDb } from './fake-db';
import { MailSender, OutgoingMail } from '../../mail/mail-sender';
import { RateLimiter } from '../rate-limit';
import { AuthCtx, registerUser } from '../service';
import { fakeVerifyForTiming } from '../password';

// Module-level spy (AuthCtx carries no hashing dependency): wrap the real
// implementation so behavior is untouched — we only count invocations.
vi.mock('../password', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../password')>();
  return {
    ...actual,
    fakeVerifyForTiming: vi.fn(actual.fakeVerifyForTiming),
  };
});

const fakeVerify = vi.mocked(fakeVerifyForTiming);

class RecordingMailer implements MailSender {
  readonly sent: OutgoingMail[] = [];
  async send(mail: OutgoingMail): Promise<void> {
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

beforeEach(() => {
  fakeVerify.mockClear();
});

describe('registerUser timing equalization (P5-H)', () => {
  it('the verified-exists path invokes the equalizer exactly once', async () => {
    const { ctx, db, mailer } = makeCtx();
    await db.createUser({ email: EMAIL, passwordHash: 'irrelevant' });
    const user = (await db.findUserByEmail(EMAIL))!;
    user.emailVerifiedAt = new Date(ctx.now.getTime());

    const result = await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    expect(result).toEqual({ ok: true }); // response shape unchanged
    expect(fakeVerify).toHaveBeenCalledTimes(1);
    // Real behavior kept: notice mail, nothing created or consumed.
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.kind).toBe('already-registered');
    expect(db.consents).toHaveLength(0);
  });

  it('the unverified re-issue path keeps its real work AND invokes the equalizer exactly once', async () => {
    const { ctx, db, mailer } = makeCtx();
    await db.createUser({ email: EMAIL, passwordHash: 'irrelevant' });

    const result = await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    expect(result).toEqual({ ok: true }); // identical shape to a fresh registration
    expect(fakeVerify).toHaveBeenCalledTimes(1);
    // Real work still happened: a fresh verify link was issued by rotation.
    const mail = mailer.sent[0];
    expect(mail?.kind).toBe('verify');
    const token = mail?.kind === 'verify' ? mail.verificationUrl.split('token=')[1] ?? '' : '';
    expect(token).not.toBe('');
    expect(db.tokens.filter((t) => t.purpose === 'EMAIL_VERIFY')).toHaveLength(1);
    expect(await db.findUserByEmail(EMAIL)).not.toBeNull();
  });

  it('the fresh-registration path is unaffected — no equalizer call, real hash only', async () => {
    const { ctx, db, mailer } = makeCtx();
    const result = await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    expect(result).toEqual({ ok: true });
    expect(fakeVerify).not.toHaveBeenCalled();
    expect(mailer.sent[0]?.kind).toBe('verify');
    expect((await db.findUserByEmail(EMAIL))?.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(db.consents.map((c) => c.kind)).toEqual(['TERMS', 'PRIVACY']);
  });

  it('rate limiting is consumed before any exists-path return and the equalizer never fires when limited', async () => {
    const { ctx, db } = makeCtx();
    await db.createUser({ email: EMAIL, passwordHash: 'irrelevant' });
    for (let i = 0; i < 5; i += 1) {
      const r = await registerUser({ email: EMAIL, password: PASSWORD, ip: '7.7.7.7', acceptedTerms: true }, ctx);
      expect(r.ok).toBe(true);
      expect(fakeVerify).toHaveBeenCalledTimes(i + 1); // exists path each time
    }
    fakeVerify.mockClear();
    const sixth = await registerUser({ email: EMAIL, password: PASSWORD, ip: '7.7.7.7', acceptedTerms: true }, ctx);
    expect(sixth?.ok === false && sixth.error.code).toBe('RATE_LIMITED');
    expect(fakeVerify).not.toHaveBeenCalled(); // refused before any lookup
  });

  it('INVALID_INPUT never reaches the database or the equalizer (pre-rate-limit boundary)', async () => {
    const { ctx, db } = makeCtx();
    const bad = await registerUser({ email: 'not-an-email', password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    expect(bad.ok).toBe(false);
    expect(fakeVerify).not.toHaveBeenCalled();
    expect(db.users.size).toBe(0);
  });
});
