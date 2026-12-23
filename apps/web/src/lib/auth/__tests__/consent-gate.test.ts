import { describe, expect, it } from 'vitest';
import { InMemoryAuthDb } from './fake-db';
import { MailSender, OutgoingMail } from '../../mail/mail-sender';
import { RateLimiter } from '../rate-limit';
import { AuthCtx, registerUser } from '../service';

/**
 * Consent-gate contract (P5 PR-C): consent rows exist ONLY for a registration
 * that carried explicit acceptance. The service is the enforcement point —
 * the UI checkbox is not trusted on its own.
 */

class RecordingMailer implements MailSender {
  readonly sent: OutgoingMail[] = [];
  async send(mail: OutgoingMail): Promise<void> {
    this.sent.push(mail);
  }
}

const PASSWORD = 'trustno1 a1';
const EMAIL = 'pavan@credora.example';

function makeCtx(now = new Date('2026-12-23T10:00:00Z')): {
  ctx: AuthCtx;
  db: InMemoryAuthDb;
  mailer: RecordingMailer;
} {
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

describe('registration consent gate (P5)', () => {
  it('records the TERMS and PRIVACY consent rows only after explicit acceptance', async () => {
    const { ctx, db } = makeCtx();
    const result = await registerUser(
      { email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true },
      ctx,
    );
    expect(result).toEqual({ ok: true });
    expect(db.consents.map((c) => c.kind)).toEqual(['TERMS', 'PRIVACY']);
    expect(db.consents.every((c) => c.userId === (db.users.values().next().value as { id: string }).id)).toBe(true);
  });

  it('refuses registration and records NO consent when acceptance is false', async () => {
    const { ctx, db, mailer } = makeCtx();
    const result = await registerUser(
      { email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: false },
      ctx,
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: 'Check the form and try again' },
    });
    expect(db.users.size).toBe(0);
    expect(db.consents).toEqual([]);
    expect(db.tokens).toEqual([]);
    expect(mailer.sent).toEqual([]);
  });

  it('refuses registration and records NO consent when acceptance is missing', async () => {
    const { ctx, db } = makeCtx();
    // Simulates a stale or hand-crafted action payload without the field.
    const result = await registerUser(
      { email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: undefined as never },
      ctx,
    );
    expect(result.ok).toBe(false);
    expect(db.users.size).toBe(0);
    expect(db.consents).toEqual([]);
  });

  it('never records consent on the already-registered path (no account created)', async () => {
    const { ctx, db, mailer } = makeCtx();
    await registerUser({ email: EMAIL, password: PASSWORD, ip: '1.2.3.4', acceptedTerms: true }, ctx);
    const consentsBefore = db.consents.length;
    const usersBefore = db.users.size;

    const second = await registerUser(
      { email: EMAIL, password: 'different 999', ip: '5.6.7.8', acceptedTerms: true },
      ctx,
    );
    expect(second).toEqual({ ok: true });
    expect(db.users.size).toBe(usersBefore);
    expect(db.consents.length).toBe(consentsBefore);
    expect(mailer.sent.at(-1)?.kind).toBe('already-registered');
  });
});
