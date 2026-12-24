import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ENGINE_VERSION } from '@credora/engine';
import { runSeed } from '../../../../../../prisma/seed';
import { DEMO_EMAIL } from '../../../../../../prisma/demo-data';
import { PrismaAuthDb } from '../../auth/auth-db';
import { authorizeUser, type AuthCtx } from '../../auth/service';
import { RateLimiter, authRateLimitConfig } from '../../auth/rate-limit';
import type { MailSender } from '../../mail/mail-sender';

/**
 * PostgreSQL integration tests (demo-readiness). The unit tests above cannot
 * prove what the seeder WRITES; these run the REAL seeder against a real
 * PostgreSQL database and are skipped unless TEST_DATABASE_URL is set — the
 * plain unit suite never touches a database (same skip contract as the other
 * integration suites).
 *
 * Covered here, per the demo-readiness acceptance criteria:
 * - seeding with DEMO_PASSWORD set → Argon2id hash verifies, emailVerifiedAt set
 * - seeding with DEMO_PASSWORD unset → placeholder hash, non-loginable
 * - idempotent re-runs: same row counts, zero new snapshot days (daily dedupe)
 * - the demo/real firewall: every seeded row is DEMO-source, zero USER_ENTERED
 * - at most one snapshot per UTC day per engine version after two runs
 * - the REAL authorizeUser succeeds with the seeded credentials, fails with
 *   INVALID_CREDENTIALS on a wrong password, and rate limiting still engages
 * - the seeded data carries an engine-generated plan with ruleIds
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const database = TEST_DATABASE_URL ? describe : describe.skip;

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      TEST_DATABASE_URL ??
      'postgresql://placeholder:placeholder@localhost:5432/placeholder',
  }),
});

const DEMO_PASSWORD = 'Demo-Credora-2026';

/** process.env.NODE_ENV is typed read-only; the seeder reads it at runtime. */
function setNodeEnv(value: string | undefined): void {
  (process.env as Record<string, string | undefined>).NODE_ENV = value;
}

const noMail: MailSender = { send: async () => undefined };

function authCtx(now: Date): AuthCtx {
  return {
    db: new PrismaAuthDb(prisma),
    mailer: noMail,
    limiter: new RateLimiter(authRateLimitConfig),
    origin: 'http://localhost:3000',
    now,
  };
}

database('PostgreSQL integration — demo seed, firewall, and login path', () => {
  // Leave the shared database clean for the OTHER integration suites: they
  // never created Enquiry rows, so their own cleanup does not delete them —
  // leftover demo rows would trip their FK-based teardown.
  afterAll(async () => {
    await prisma.profileSnapshot.deleteMany({});
    await prisma.reportCheck.deleteMany({});
    await prisma.actionItem.deleteMany({});
    await prisma.actionPlan.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.account.deleteMany({});
    await prisma.enquiry.deleteMany({});
    await prisma.creditProfile.deleteMany({});
    await prisma.consentRecord.deleteMany({});
    await prisma.authToken.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Child-first cleanup between tests; all suites share this database and
    // clear ALL rows, so nothing may reference a user before deletion.
    await prisma.profileSnapshot.deleteMany({});
    await prisma.reportCheck.deleteMany({});
    await prisma.actionItem.deleteMany({});
    await prisma.actionPlan.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.account.deleteMany({});
    await prisma.enquiry.deleteMany({});
    await prisma.creditProfile.deleteMany({});
    await prisma.consentRecord.deleteMany({});
    await prisma.authToken.deleteMany({});
    await prisma.user.deleteMany({});
  });

  it('seeds a loginable demo account when DEMO_PASSWORD is set, and logs in through the REAL authorizeUser', async () => {
    process.env.DEMO_PASSWORD = DEMO_PASSWORD;
    try {
      await runSeed();

      const user = await prisma.user.findUnique({
        where: { email: DEMO_EMAIL },
        select: { id: true, passwordHash: true, emailVerifiedAt: true },
      });
      expect(user).not.toBeNull();
      expect(user!.emailVerifiedAt).not.toBeNull();
      expect(user!.passwordHash).not.toBe('DEMO-NO-LOGIN');

      // The ordinary login path — no demo bypass anywhere.
      const ok = await authorizeUser(
        { email: DEMO_EMAIL, password: DEMO_PASSWORD },
        authCtx(new Date()),
        '203.0.113.7',
      );
      expect(ok.ok).toBe(true);

      const wrong = await authorizeUser(
        { email: DEMO_EMAIL, password: 'wrong-password-1' },
        authCtx(new Date()),
        '203.0.113.8',
      );
      expect(wrong.ok).toBe(false);
      if (!wrong.ok) expect(wrong.error.code).toBe('INVALID_CREDENTIALS');

      // Rate limiting still engages: 5 login attempts per 15-minute window.
      const limitedCtx = authCtx(new Date());
      let last;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        last = await authorizeUser(
          { email: 'nobody@credora.test', password: 'wrong-password-1' },
          limitedCtx,
          '203.0.113.9',
        );
      }
      expect(last!.ok).toBe(false);
      if (!last!.ok) expect(last!.error.code).toBe('RATE_LIMITED');
    } finally {
      delete process.env.DEMO_PASSWORD;
    }
  });

  it('seeds a non-loginable demo identity when DEMO_PASSWORD is unset (byte-for-byte prior behavior)', async () => {
    delete process.env.DEMO_PASSWORD;
    await runSeed();

    const user = await prisma.user.findUnique({
      where: { email: DEMO_EMAIL },
      select: { passwordHash: true, emailVerifiedAt: true },
    });
    expect(user!.passwordHash).toBe('DEMO-NO-LOGIN');
    expect(user!.emailVerifiedAt).toBeNull();

    const attempt = await authorizeUser(
      { email: DEMO_EMAIL, password: 'anything-goes-1' },
      authCtx(new Date()),
      '203.0.113.10',
    );
    expect(attempt.ok).toBe(false);
    if (!attempt.ok) expect(['INVALID_CREDENTIALS', 'UNVERIFIED_EMAIL']).toContain(attempt.error.code);
  });

  it('is idempotent: re-running produces the same row counts and zero new snapshot days', async () => {
    process.env.DEMO_PASSWORD = DEMO_PASSWORD;
    try {
      await runSeed();
      const before = {
        accounts: await prisma.account.count({ where: { profile: { user: { email: DEMO_EMAIL } } } }),
        payments: await prisma.payment.count({
          where: { account: { profile: { user: { email: DEMO_EMAIL } } } },
        }),
        enquiries: await prisma.enquiry.count({ where: { profile: { user: { email: DEMO_EMAIL } } } }),
        snapshots: await prisma.profileSnapshot.count({
          where: { profile: { user: { email: DEMO_EMAIL } } },
        }),
      };

      await runSeed();
      const after = {
        accounts: await prisma.account.count({ where: { profile: { user: { email: DEMO_EMAIL } } } }),
        payments: await prisma.payment.count({
          where: { account: { profile: { user: { email: DEMO_EMAIL } } } },
        }),
        enquiries: await prisma.enquiry.count({ where: { profile: { user: { email: DEMO_EMAIL } } } }),
        snapshots: await prisma.profileSnapshot.count({
          where: { profile: { user: { email: DEMO_EMAIL } } },
        }),
      };

      expect(after).toEqual(before);
      expect(before.snapshots).toBe(10);
      expect(before.accounts).toBe(4);
    } finally {
      delete process.env.DEMO_PASSWORD;
    }
  });

  it('respects the seed firewall: every seeded row is DEMO-source and no USER_ENTERED rows exist', async () => {
    process.env.DEMO_PASSWORD = DEMO_PASSWORD;
    try {
      await runSeed();

      const profiles = await prisma.creditProfile.findMany({
        where: { user: { email: DEMO_EMAIL } },
        select: { source: true, score: true, scoreBand: true, isCurrent: true },
      });
      expect(profiles).toHaveLength(1);
      expect(profiles[0]!.source).toBe('DEMO');
      expect(profiles[0]!.score).toBe(712);

      // Zero USER_ENTERED rows anywhere after seeding.
      expect(await prisma.creditProfile.count({ where: { source: 'USER_ENTERED' } })).toBe(0);

      // Every child row hangs off the DEMO profile.
      const demoProfileId = (
        await prisma.creditProfile.findFirstOrThrow({ where: { source: 'DEMO' }, select: { id: true } })
      ).id;
      expect(await prisma.account.count({ where: { profileId: { not: demoProfileId } } })).toBe(0);
      expect(await prisma.enquiry.count({ where: { profileId: { not: demoProfileId } } })).toBe(0);
      expect(await prisma.profileSnapshot.count({ where: { profileId: { not: demoProfileId } } })).toBe(0);
      expect(await prisma.actionPlan.count({ where: { profileId: { not: demoProfileId } } })).toBe(0);
    } finally {
      delete process.env.DEMO_PASSWORD;
    }
  });

  it('keeps the snapshot dedupe: at most one per UTC day per engine version across two seed runs', async () => {
    process.env.DEMO_PASSWORD = DEMO_PASSWORD;
    try {
      await runSeed();
      await runSeed();

      const rows = await prisma.profileSnapshot.findMany({
        where: { profile: { user: { email: DEMO_EMAIL } } },
        select: { capturedAt: true, engineVersion: true },
      });
      expect(rows).toHaveLength(10);
      const dayKeys = new Set(
        rows.map(
          (row) =>
            `${row.engineVersion}:${Date.UTC(
              row.capturedAt.getUTCFullYear(),
              row.capturedAt.getUTCMonth(),
              row.capturedAt.getUTCDate(),
            )}`,
        ),
      );
      expect(dayKeys.size).toBe(10);
      expect(rows.every((row) => row.engineVersion === ENGINE_VERSION)).toBe(true);
    } finally {
      delete process.env.DEMO_PASSWORD;
    }
  });

  it('persists the engine-generated plan with reasons and rule links', async () => {
    process.env.DEMO_PASSWORD = DEMO_PASSWORD;
    try {
      await runSeed();

      const plan = await prisma.actionPlan.findFirst({
        where: { profile: { user: { email: DEMO_EMAIL } } },
        include: { items: true },
      });
      expect(plan).not.toBeNull();
      expect(plan!.engineVersion).toBe(ENGINE_VERSION);
      expect(plan!.items.length).toBeGreaterThanOrEqual(1);
      for (const item of plan!.items) {
        expect(item.rationale.length).toBeGreaterThan(0);
        expect(item.ruleId).toMatch(/^ACT-\d{3}$/);
      }
      expect(plan!.items.map((item) => item.kind)).toContain('REDUCE_UTILIZATION');
    } finally {
      delete process.env.DEMO_PASSWORD;
    }
  });

  it('fail-closed: refuses to seed with DEMO_PASSWORD set in production, leaving the demo identity non-loginable', async () => {
    // Baseline first: the identity exists in its dev form, then a production
    // run with DEMO_PASSWORD set must change nothing about it.
    delete process.env.DEMO_PASSWORD;
    await runSeed();

    const prevNodeEnv = process.env.NODE_ENV;
    setNodeEnv('production');
    process.env.DEMO_PASSWORD = DEMO_PASSWORD;
    try {
      await expect(runSeed()).rejects.toThrow(/DEMO_PASSWORD is set in production/);

      const user = await prisma.user.findUnique({
        where: { email: DEMO_EMAIL },
        select: { passwordHash: true, emailVerifiedAt: true },
      });
      expect(user).not.toBeNull();
      expect(user!.passwordHash).toBe('DEMO-NO-LOGIN');
      expect(user!.emailVerifiedAt).toBeNull();
    } finally {
      setNodeEnv(prevNodeEnv);
      delete process.env.DEMO_PASSWORD;
    }
  });

  it('fail-closed: an empty or whitespace-only DEMO_PASSWORD is set-and-invalid in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    setNodeEnv('production');
    process.env.DEMO_PASSWORD = '   ';
    try {
      await expect(runSeed()).rejects.toThrow(/DEMO_PASSWORD is set in production/);
    } finally {
      setNodeEnv(prevNodeEnv);
      delete process.env.DEMO_PASSWORD;
    }
  });

  it('production with DEMO_PASSWORD properly absent still seeds the non-loginable placeholder identity', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    setNodeEnv('production');
    delete process.env.DEMO_PASSWORD;
    try {
      await runSeed();

      const user = await prisma.user.findUnique({
        where: { email: DEMO_EMAIL },
        select: { passwordHash: true, emailVerifiedAt: true },
      });
      expect(user).not.toBeNull();
      expect(user!.passwordHash).toBe('DEMO-NO-LOGIN');
      expect(user!.emailVerifiedAt).toBeNull();
    } finally {
      setNodeEnv(prevNodeEnv);
    }
  });
});
