import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaDataRightsDb } from '../data-db';
import { buildDataExport } from '../export-shape';
import { deleteAllMyData } from '../service';
import { PrismaAuthDb } from '../../auth/auth-db';
import { generateRawToken, hashToken } from '../../auth/tokens';
import { hashPassword } from '../../auth/password';

/**
 * PostgreSQL integration tests for the DPDP data-rights flows. Like the
 * auth-db and plan-db suites, these run against a real PostgreSQL database
 * and are skipped unless TEST_DATABASE_URL is set — the in-memory fake
 * cannot prove transaction semantics.
 *
 * Covered, per the PR-B acceptance criteria:
 * - deleting a user leaves ZERO rows in EVERY user-linked table
 * - a simulated mid-transaction failure rolls back the ENTIRE deletion
 *   (account intact, outstanding token still usable afterwards)
 * - the export contains exactly the requesting user's records — including
 *   both DEMO and USER_ENTERED profiles — and never another user's
 * - money crosses the export boundary as base-10 strings on real data
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const database = TEST_DATABASE_URL ? describe : describe.skip;

// Prisma 7 requires an adapter at construction — pass the CI's build-time
// placeholder when TEST_DATABASE_URL is absent so the constructor validates
// while the suite stays skipped and never connects.
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      TEST_DATABASE_URL ??
      'postgresql://placeholder:placeholder@localhost:5432/placeholder',
  }),
});

/** Indexed fixture access that satisfies noUncheckedIndexedAccess honestly. */
function must<T>(item: T | undefined): T {
  if (item === undefined) throw new Error('fixture item missing');
  return item;
}

function seededAt(offsetDays: number): Date {
  return new Date(new Date('2026-12-01T10:00:00Z').getTime() + offsetDays * 24 * 60 * 60_000);
}

/**
 * Representative records across EVERY user-linked table:
 * CreditProfile (one DEMO + one USER_ENTERED), Account, Payment, Enquiry,
 * ProfileSnapshot, ActionPlan, ActionItem, ReportCheck, AuthToken,
 * ConsentRecord.
 */
async function seedUserTree(userId: string): Promise<void> {
  await prisma.consentRecord.createMany({
    data: [
      { userId, kind: 'TERMS', grantedAt: seededAt(0) },
      { userId, kind: 'PRIVACY', grantedAt: seededAt(0) },
    ],
  });

  const userEntered = await prisma.creditProfile.create({
    data: {
      userId,
      source: 'USER_ENTERED',
      isCurrent: true,
      score: 720,
      scoreBand: 'GOOD',
      isThinFile: false,
      monthlyIncomePaise: 15000000n,
      createdAt: seededAt(1),
    },
  });
  const demo = await prisma.creditProfile.create({
    data: {
      userId,
      source: 'DEMO',
      isCurrent: false,
      createdAt: seededAt(2),
    },
  });

  const card = await prisma.account.create({
    data: {
      profileId: userEntered.id,
      type: 'CREDIT_CARD',
      lender: 'Sample Bank',
      creditLimitPaise: 50000000n,
      currentBalancePaise: 30000000n,
      openedOn: seededAt(3),
      status: 'ACTIVE',
    },
  });
  await prisma.payment.createMany({
    data: [
      {
        accountId: card.id,
        dueOn: seededAt(4),
        status: 'ON_TIME',
        daysLate: 0,
        amountPaise: 2500000n,
        reportedOn: seededAt(4),
      },
      {
        accountId: card.id,
        dueOn: seededAt(5),
        status: 'MISSED',
        daysLate: 0,
        amountPaise: null,
        resolvedAt: null,
      },
    ],
  });
  await prisma.account.create({
    data: {
      profileId: userEntered.id,
      type: 'HOME_LOAN',
      currentBalancePaise: 4000000000n,
      monthlyEmiPaise: 3500000n,
      tenureMonths: 240,
      status: 'ACTIVE',
    },
  });
  await prisma.enquiry.create({
    data: {
      profileId: userEntered.id,
      requestedOn: seededAt(6),
      purpose: 'CREDIT_CARD',
      lender: 'Other Bank',
    },
  });
  await prisma.profileSnapshot.create({
    data: {
      profileId: userEntered.id,
      capturedAt: seededAt(7),
      engineVersion: '1.0.0-p1',
      summaryJson: { strength: 72, factors: [] },
    },
  });
  const plan = await prisma.actionPlan.create({
    data: {
      profileId: userEntered.id,
      status: 'IN_PROGRESS',
      engineVersion: '1.0.0-p1',
      generatedAt: seededAt(7),
    },
  });
  await prisma.actionItem.create({
    data: {
      planId: plan.id,
      kind: 'REDUCE_UTILIZATION',
      priority: 1,
      expectedImpact: 'high leverage on your profile',
      rationale: 'Aggregate utilization is above 50%.',
      status: 'PENDING',
      payDownPaise: 5000000n,
      ruleId: 'ACT-001',
    },
  });
  await prisma.reportCheck.create({
    data: {
      profileId: userEntered.id,
      checkedAt: seededAt(8),
      findingsJson: [],
    },
  });
  await prisma.authToken.create({
    data: {
      userId,
      tokenHash: hashToken(generateRawToken()),
      purpose: 'EMAIL_VERIFY',
      expiresAt: seededAt(9),
    },
  });
  // The DEMO profile carries one child of its own, so the delete must walk
  // every profile, not just the current one.
  await prisma.enquiry.create({
    data: {
      profileId: demo.id,
      requestedOn: seededAt(2),
      purpose: 'OTHER',
      lender: null,
    },
  });
}

/** Total row count per table across ALL users — used for residual checks. */
interface TableCounts {
  users: number;
  profiles: number;
  accounts: number;
  payments: number;
  enquiries: number;
  snapshots: number;
  plans: number;
  items: number;
  checks: number;
  tokens: number;
  consents: number;
}

async function tableCounts(): Promise<TableCounts> {
  const [
    users, profiles, accounts, payments, enquiries, snapshots, plans, items, checks, tokens, consents,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.creditProfile.count(),
    prisma.account.count(),
    prisma.payment.count(),
    prisma.enquiry.count(),
    prisma.profileSnapshot.count(),
    prisma.actionPlan.count(),
    prisma.actionItem.count(),
    prisma.reportCheck.count(),
    prisma.authToken.count(),
    prisma.consentRecord.count(),
  ]);
  return {
    users, profiles, accounts, payments, enquiries, snapshots, plans, items, checks, tokens, consents,
  };
}


database('PostgreSQL integration — DPDP data rights', () => {
  afterAll(async () => {
    // Leave the shared database pristine for the sibling integration suites:
    // they are serialized with this one, and their child-first cleanup does
    // not cover enquiries (they never create any — this suite does).
    await prisma.actionItem.deleteMany({});
    await prisma.actionPlan.deleteMany({});
    await prisma.profileSnapshot.deleteMany({});
    await prisma.reportCheck.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.account.deleteMany({});
    await prisma.enquiry.deleteMany({});
    await prisma.creditProfile.deleteMany({});
    await prisma.authToken.deleteMany({});
    await prisma.consentRecord.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Child-first cleanup between tests. This suite shares one serialized
    // database with the other integration suites, so ALL rows are cleared —
    // including consentRecords, which the auth suite's cleanup does not
    // cover (it never creates any).
    await prisma.actionItem.deleteMany({});
    await prisma.actionPlan.deleteMany({});
    await prisma.profileSnapshot.deleteMany({});
    await prisma.reportCheck.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.account.deleteMany({});
    await prisma.enquiry.deleteMany({});
    await prisma.creditProfile.deleteMany({});
    await prisma.authToken.deleteMany({});
    await prisma.consentRecord.deleteMany({});
    await prisma.user.deleteMany({});
  });

  it('deleting a user leaves ZERO rows in every user-linked table; other users are untouched', async () => {
    const passwordHash = await hashPassword('deleteme-password-1');
    const userA = await prisma.user.create({
      data: { email: 'eraser@credora-test.example', passwordHash },
      select: { id: true },
    });
    const userB = await prisma.user.create({
      data: { email: 'survivor@credora-test.example', passwordHash },
      select: { id: true },
    });
    await seedUserTree(userA.id);
    await seedUserTree(userB.id);

    const before = await tableCounts();
    expect(before.profiles).toBe(4); // 2 profiles per user (DEMO + USER_ENTERED)

    const db = new PrismaDataRightsDb(prisma);
    const result = await db.deleteUserTree(userA.id, new Date('2026-12-23T10:00:00Z'));

    // Every row the transaction reported deleting matches the seed.
    expect(result).toEqual({
      payments: 2,
      actionItems: 1,
      accounts: 2,
      actionPlans: 1,
      enquiries: 2,
      snapshots: 1,
      reportChecks: 1,
      profiles: 2,
      tokens: 1,
      consents: 3, // 2 seeded + the transient DATA_DELETION record
    });

    // ZERO user-linked rows remain — checked per user relation, not by count
    // arithmetic, so a mis-scoped filter cannot hide a residual row.
    expect(await prisma.creditProfile.count({ where: { userId: userA.id } })).toBe(0);
    expect(await prisma.authToken.count({ where: { userId: userA.id } })).toBe(0);
    expect(await prisma.consentRecord.count({ where: { userId: userA.id } })).toBe(0);
    expect(await prisma.account.count({ where: { profile: { userId: userA.id } } })).toBe(0);
    expect(await prisma.payment.count({ where: { account: { profile: { userId: userA.id } } } })).toBe(0);
    expect(await prisma.enquiry.count({ where: { profile: { userId: userA.id } } })).toBe(0);
    expect(await prisma.profileSnapshot.count({ where: { profile: { userId: userA.id } } })).toBe(0);
    expect(await prisma.actionPlan.count({ where: { profile: { userId: userA.id } } })).toBe(0);
    expect(await prisma.actionItem.count({ where: { plan: { profile: { userId: userA.id } } } })).toBe(0);
    expect(await prisma.reportCheck.count({ where: { profile: { userId: userA.id } } })).toBe(0);
    expect(await prisma.user.findUnique({ where: { id: userA.id } })).toBeNull();

    // User B: every row intact, byte-for-byte in count.
    const after = await tableCounts();
    expect(after).toEqual({
      ...before,
      users: before.users - 1,
      profiles: before.profiles - 2,
      accounts: before.accounts - 2,
      payments: before.payments - 2,
      enquiries: before.enquiries - 2,
      snapshots: before.snapshots - 1,
      plans: before.plans - 1,
      items: before.items - 1,
      checks: before.checks - 1,
      tokens: before.tokens - 1,
      // Only user A's two SEEDED consent rows leave the pre-existing pool:
      // the transient DATA_DELETION record is created and removed inside the
      // deletion transaction, so it never appears in either count.
      consents: before.consents - 2,
    });
    const survivorProfiles = await prisma.creditProfile.count({ where: { userId: userB.id } });
    expect(survivorProfiles).toBe(2);
  });

  it('a mid-transaction failure rolls back the ENTIRE deletion; the account is intact and the token still usable', async () => {
    const passwordHash = await hashPassword('deleteme-password-1');
    const user = await prisma.user.create({
      data: { email: 'rollback@credora-test.example', passwordHash },
      select: { id: true },
    });
    await seedUserTree(user.id);
    const countsBefore = await tableCounts();

    const failing = new PrismaDataRightsDb(prisma, true); // test seam: throw before user delete
    await expect(failing.deleteUserTree(user.id, new Date())).rejects.toThrow(
      'injected mid-transaction failure',
    );

    // NOTHING was deleted — the transaction rolled back whole.
    expect(await tableCounts()).toEqual(countsBefore);
    expect(await prisma.user.findUnique({ where: { id: user.id } })).not.toBeNull();
    expect(await prisma.creditProfile.count({ where: { userId: user.id } })).toBe(2);
    expect(await prisma.account.count({ where: { profile: { userId: user.id } } })).toBe(2);
    expect(await prisma.payment.count({ where: { account: { profile: { userId: user.id } } } })).toBe(2);
    expect(await prisma.consentRecord.count({ where: { userId: user.id } })).toBe(2);

    // The outstanding verification token survived the rollback and remains
    // fully usable on the real auth path.
    const token = await prisma.authToken.findFirst({ where: { userId: user.id } });
    expect(token).not.toBeNull();
    const consumed = await new PrismaAuthDb(prisma).verifyEmailAtomically({
      tokenHash: token!.tokenHash,
      now: new Date('2026-12-02T10:00:00Z'),
    });
    expect(consumed).toEqual({ userId: user.id });

    // And the same deletion succeeds once the transient failure is gone.
    const result = await new PrismaDataRightsDb(prisma).deleteUserTree(
      user.id,
      new Date('2026-12-23T10:00:00Z'),
    );
    expect(result.profiles).toBe(2);
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
  });

  it('wrong-password re-authentication deletes nothing', async () => {
    const passwordHash = await hashPassword('deleteme-password-1');
    const user = await prisma.user.create({
      data: { email: 'wrongpass@credora-test.example', passwordHash },
      select: { id: true },
    });
    await seedUserTree(user.id);
    const countsBefore = await tableCounts();

    const result = await deleteAllMyData(new PrismaDataRightsDb(prisma), {
      userId: user.id,
      password: 'not-the-password-9',
    });

    expect(result).toEqual({ ok: false, error: { code: 'INVALID_CREDENTIALS' } });
    expect(await tableCounts()).toEqual(countsBefore);
  });

  it('the export contains exactly the requesting user’s records — cross-user isolation, both sources, string money', async () => {
    const passwordHash = 'seed-hash-not-real';
    const userA = await prisma.user.create({
      data: {
        email: 'exporter@credora-test.example',
        passwordHash,
        phone: '+911111111111',
        emailVerifiedAt: seededAt(0),
      },
      select: { id: true },
    });
    const userB = await prisma.user.create({
      data: {
        email: 'other@credora-test.example',
        passwordHash,
        phone: '+919999999999',
        // B verified, A not — the export must reflect only the caller.
        emailVerifiedAt: null,
      },
      select: { id: true },
    });
    await seedUserTree(userA.id);
    // User B's consent trail: one revoked entry — its absence (and the
    // overall count) proves cross-user consent isolation below.
    await prisma.consentRecord.createMany({
      data: [
        { userId: userB.id, kind: 'TERMS', grantedAt: seededAt(0) },
        { userId: userB.id, kind: 'PRIVACY', grantedAt: seededAt(0), revokedAt: seededAt(1) },
      ],
    });
    await prisma.creditProfile.create({
      data: {
        userId: userB.id,
        source: 'USER_ENTERED',
        isCurrent: true,
        createdAt: seededAt(1),
        accounts: {
          create: {
            type: 'CREDIT_CARD',
            lender: 'Bank of the Other User',
            creditLimitPaise: 10000000n,
            currentBalancePaise: 5000000n,
            status: 'ACTIVE',
          },
        },
      },
    });

    const db = new PrismaDataRightsDb(prisma);
    const row = await db.exportUserData(userA.id);
    expect(row).not.toBeNull();

    const doc = buildDataExport(row!, new Date('2026-12-23T10:00:00Z'));
    const json = JSON.stringify(doc);

    // Own data present — both DEMO and USER_ENTERED, with all relations.
    expect(doc.user.email).toBe('exporter@credora-test.example');
    // Personal account fields: exactly the requesting user's, never B's.
    expect(doc.user.phone).toBe('+911111111111');
    expect(doc.user.emailVerifiedAt).toBe(seededAt(0).toISOString());
    expect(json).not.toContain('+919999999999');
    expect(json).not.toContain('other@credora-test.example');
    expect(doc.profiles.map((p) => p.source).sort()).toEqual(['DEMO', 'USER_ENTERED']);
    expect(doc.profiles.flatMap((p) => p.accounts).map((a) => a.lender)).toContain('Sample Bank');

    // Consent trail: exactly the requesting user's two seeded rows, ISO
    // strings, revokedAt null — user B's revoked PRIVACY row is absent.
    expect(doc.consents).toHaveLength(2);
    expect(doc.consents.map((c) => c.kind).sort()).toEqual(['PRIVACY', 'TERMS']);
    expect(doc.consents.every((c) => c.revokedAt === null)).toBe(true);
    for (const consent of doc.consents) {
      expect(consent.grantedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }

    // Another user's data absent — by lender string and by profile identity.
    expect(json).not.toContain('Bank of the Other User');
    const otherProfile = await prisma.creditProfile.findFirst({ where: { userId: userB.id } });
    expect(otherProfile).not.toBeNull();
    expect(json).not.toContain(otherProfile!.id);

    // Credential material absent on a real-data document.
    expect(json).not.toContain('passwordHash');
    expect(json).not.toContain('tokenHash');
    expect(json).not.toContain('sessionVersion');

    // Money contract on real rows: every paise value is a base-10 string.
    const exportedProfile = must(
      doc.profiles.find((p) => p.source === 'USER_ENTERED'),
    );
    const exportedCard = must(exportedProfile.accounts.find((a) => a.lender === 'Sample Bank'));
    expect(exportedCard.creditLimitPaise).toBe('50000000');
    expect(exportedCard.currentBalancePaise).toBe('30000000');
    expect(must(exportedCard.payments[0]).amountPaise).toBe('2500000');
    for (const value of [exportedCard.creditLimitPaise!, exportedCard.currentBalancePaise!]) {
      expect(value).toMatch(/^\d+$/);
    }

    // Unsigned-out caller gets nothing: an unknown user id exports null.
    expect(await db.exportUserData('no-such-user')).toBeNull();
  });
});
