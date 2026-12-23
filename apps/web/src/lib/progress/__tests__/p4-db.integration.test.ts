import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ENGINE_VERSION } from '@credora/engine';

import { PrismaProgressStore, parseSummary } from '../store';
import { PrismaReportCheckStore, parseStoredPayload } from '../../report-check/store';
import type { SnapshotSummary } from '../types';
import { forkProfileTreeTx } from '../../profile/profile-db';

/**
 * PostgreSQL integration tests (P4). The in-memory fakes cannot prove real
 * concurrent-transaction semantics; these run the REAL Prisma stores against
 * a real PostgreSQL database and are skipped unless TEST_DATABASE_URL is set.
 *
 * Covered here, per the locked decisions:
 * - racing daily snapshot captures leave exactly ONE row (locked decision A2)
 * - snapshot immutability: a same-day re-capture never rewrites the row
 * - report-check persistence round-trips findings through the Json column
 * - a DEMO fork starts a FRESH timeline: snapshots and report checks are
 *   NOT copied onto the fork (locked decision A4)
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

const summary: SnapshotSummary = {
  engineVersion: ENGINE_VERSION,
  available: true,
  strength: 72.5,
  band: 'GOOD',
  factors: [{ key: 'PAYMENT_HISTORY', score: 0.9, weight: 0.35, evidence: 'mostly on time' }],
  trace: [{ rule: 'PS-001', message: 'composite of weighted factors', output: 72.5 }],
  dqFindings: [],
  utilizationRatio: 0.8,
  utilizationBand: 'HIGH',
};

const findingsPayload = {
  engineVersion: ENGINE_VERSION,
  findings: [
    {
      rule: 'RC-DUP-001',
      kind: 'OBSERVED_INCONSISTENCY',
      category: 'DUPLICATE_ACCOUNT',
      severity: 'MEDIUM',
      message: 'Two accounts share the same lender, product type and credit limit.',
      locator: { section: 'ACCOUNTS', accountId: 'A1', relatedAccountIds: ['A2'] },
      context: { creditLimitPaise: '15000000', lender: 'hdfc bank', type: 'CREDIT_CARD' },
    },
  ],
  trace: [{ rule: 'RC-DUP-001', message: 'Checked every pair of entered accounts.', output: 1 }],
};

database('PostgreSQL integration — P4 progress store and report-check store', () => {
  const progressStore = new PrismaProgressStore(prisma);
  const reportCheckStore = new PrismaReportCheckStore(prisma);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Child-first cleanup between tests; the auth integration suite shares
    // this database and creates AuthToken rows.
    await prisma.profileSnapshot.deleteMany({});
    await prisma.reportCheck.deleteMany({});
    await prisma.actionItem.deleteMany({});
    await prisma.actionPlan.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.account.deleteMany({});
    await prisma.creditProfile.deleteMany({});
    await prisma.authToken.deleteMany({});
    await prisma.user.deleteMany({});
  });

  async function seedProfile(source: 'USER_ENTERED' | 'DEMO' = 'USER_ENTERED'): Promise<string> {
    const user = await prisma.user.create({
      data: { email: `p4-${Date.now()}-${Math.random()}@credora-test.example`, passwordHash: 'seed-hash' },
    });
    const profile = await prisma.creditProfile.create({
      data: { userId: user.id, source, isCurrent: true, score: 720, scoreBand: 'GOOD' },
    });
    return profile.id;
  }

  it('racing daily snapshot captures leave exactly ONE row (locked decision A2)', async () => {
    const profileId = await seedProfile();
    const now = new Date('2026-12-22T10:00:00Z');

    const outcomes = await Promise.all([
      progressStore.captureForDay(profileId, ENGINE_VERSION, summary, now),
      progressStore.captureForDay(profileId, ENGINE_VERSION, summary, new Date('2026-12-22T10:05:00Z')),
      progressStore.captureForDay(profileId, ENGINE_VERSION, summary, new Date('2026-12-22T11:00:00Z')),
    ]);

    expect(outcomes.filter((outcome) => outcome.created)).toHaveLength(1);
    const rows = await prisma.profileSnapshot.findMany({ where: { profileId } });
    expect(rows).toHaveLength(1);
  });

  it('a same-day re-capture never rewrites the existing snapshot (immutability)', async () => {
    const profileId = await seedProfile();
    const now = new Date('2026-12-22T10:00:00Z');

    const first = await progressStore.captureForDay(profileId, ENGINE_VERSION, summary, now);
    expect(first.created).toBe(true);

    const changed: SnapshotSummary = { ...summary, strength: 99.9, utilizationRatio: 0.1 };
    const second = await progressStore.captureForDay(profileId, ENGINE_VERSION, changed, new Date('2026-12-22T18:00:00Z'));
    expect(second.created).toBe(false);
    expect(second.snapshotId).toBe(first.snapshotId);

    const rows = await prisma.profileSnapshot.findMany({ where: { profileId } });
    expect(rows).toHaveLength(1);
    const stored = parseSummary(rows[0]!.summaryJson);
    expect(stored.strength).toBe(72.5); // the first analysis, untouched
  });

  it('report-check persistence round-trips findings (with paise as base-10 strings) through the Json column', async () => {
    const profileId = await seedProfile();
    const checkedAt = new Date('2026-12-22T10:00:00Z');

    const checkId = await reportCheckStore.create(profileId, findingsPayload, checkedAt);
    expect(checkId).toBeTruthy();

    const stored = await reportCheckStore.findLatest(profileId);
    expect(stored).not.toBeNull();
    expect(stored!.payload).toEqual(findingsPayload);
    expect(stored!.payload.findings[0]?.context['creditLimitPaise']).toBe('15000000');
    // The raw round-trip through the DB column is shape-identical too.
    const row = await prisma.reportCheck.findUnique({ where: { id: checkId } });
    expect(parseStoredPayload(row!.findingsJson)).toEqual(findingsPayload);
  });

  it('a DEMO fork starts a FRESH timeline — snapshots and report checks are NOT copied (locked decision A4)', async () => {
    const demoProfileId = await seedProfile('DEMO');

    // The demo persona has history: one snapshot and one report check.
    await progressStore.captureForDay(demoProfileId, ENGINE_VERSION, summary, new Date('2026-12-22T10:00:00Z'));
    await reportCheckStore.create(demoProfileId, findingsPayload, new Date('2026-12-22T10:00:00Z'));

    const forkId = await prisma.$transaction((tx) => forkProfileTreeTx(tx, demoProfileId, null, null));

    const forkSnapshots = await prisma.profileSnapshot.findMany({ where: { profileId: forkId.forkId } });
    expect(forkSnapshots).toHaveLength(0); // fresh timeline
    const forkChecks = await prisma.reportCheck.findMany({ where: { profileId: forkId.forkId } });
    expect(forkChecks).toHaveLength(0);

    // The originals stay on the DEMO profile, untouched.
    expect(await prisma.profileSnapshot.findMany({ where: { profileId: demoProfileId } })).toHaveLength(1);
    expect(await prisma.reportCheck.findMany({ where: { profileId: demoProfileId } })).toHaveLength(1);
  });
});
