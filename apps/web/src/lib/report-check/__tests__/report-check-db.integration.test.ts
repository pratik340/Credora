import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaReportCheckStore, parseStoredPayload } from '../store';
import { runReportCheck } from '../service';
import type { StoredReportCheckPayload } from '../types';
import type { ProfileRow } from '../../profile/types';
import type { ReportCheckFormInput } from '../../../schemas/report-check';

/**
 * PostgreSQL integration tests (P5-J). The in-memory fake cannot prove real
 * transaction semantics; these run the REAL PrismaReportCheckStore against a
 * real PostgreSQL database and are skipped unless TEST_DATABASE_URL is set —
 * the plain unit suite never touches a database.
 *
 * Covered here, per the latest-1 retention decision:
 * - three sequential checks leave exactly the latest one
 * - the surviving row is the newest by checkedAt with intact findingsJson
 * - a forced mid-transaction failure leaves the previous check intact
 * - retention never crosses profiles (A's prune never deletes B's row)
 * - ownership re-derivation still rejects a foreign profileId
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

database('PostgreSQL integration — report-check latest-1 retention', () => {
  const store = new PrismaReportCheckStore(prisma);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Child-first cleanup between tests. The auth integration suite shares
    // this database and creates AuthToken rows — nothing may reference a
    // user before deletion.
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

  async function seedProfile(label: string): Promise<{ profileId: string; userId: string }> {
    const user = await prisma.user.create({
      data: { email: `${label}-${Date.now()}-${Math.random()}@credora-test.example`, passwordHash: 'seed-hash' },
    });
    const profile = await prisma.creditProfile.create({
      data: { userId: user.id, source: 'USER_ENTERED', isCurrent: true, score: 720, scoreBand: 'GOOD' },
    });
    return { profileId: profile.id, userId: user.id };
  }

  /** Two payloads with visibly different findings, so the survivor is provable. */
  function payloadWith(rule: string, message: string): StoredReportCheckPayload {
    return {
      engineVersion: '0.0.0-test',
      findings: [
        {
          rule,
          kind: 'OBSERVED_INCONSISTENCY',
          category: 'DUPLICATE_ACCOUNT',
          severity: 'MEDIUM',
          message,
          locator: { section: 'ACCOUNTS', accountId: 'A1', relatedAccountIds: ['A2'] },
          context: { creditLimitPaise: '15000000' },
        },
      ],
      trace: [{ rule, message: `Checked rule ${rule}.`, output: 1 }],
    };
  }

  it('three sequential checks leave exactly the latest one', async () => {
    const { profileId } = await seedProfile('retention-a');

    const firstId = await store.create(profileId, payloadWith('RC-FIRST-001', 'first check'), new Date('2026-12-22T10:00:00Z'));
    const secondId = await store.create(profileId, payloadWith('RC-SECOND-001', 'second check'), new Date('2026-12-22T11:00:00Z'));
    const thirdId = await store.create(profileId, payloadWith('RC-THIRD-001', 'third check'), new Date('2026-12-22T12:00:00Z'));

    // Each insert succeeded, and the ids are distinct cuids.
    expect(firstId).not.toBe(secondId);
    expect(secondId).not.toBe(thirdId);

    const rows = await prisma.reportCheck.findMany({ where: { profileId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(thirdId); // the newest check survived
  });

  it('the surviving row is the newest by checkedAt with intact findingsJson', async () => {
    const { profileId } = await seedProfile('retention-b');

    await store.create(profileId, payloadWith('RC-OLD-001', 'older check'), new Date('2026-12-22T10:00:00Z'));
    const newestPayload = payloadWith('RC-NEW-001', 'newest check');
    const newestId = await store.create(profileId, newestPayload, new Date('2026-12-22T15:30:00Z'));

    const row = await prisma.reportCheck.findUniqueOrThrow({ where: { id: newestId } });
    expect(row.profileId).toBe(profileId);
    expect(row.checkedAt.getTime()).toBe(new Date('2026-12-22T15:30:00Z').getTime());
    // The persisted findings round-trip exactly — the newest payload, byte-for-byte.
    expect(parseStoredPayload(row.findingsJson)).toEqual(newestPayload);
    expect(await store.findLatest(profileId)).toMatchObject({ id: newestId, profileId });
  });

  it('a forced mid-transaction failure leaves the previous check intact', async () => {
    const { profileId } = await seedProfile('retention-c');
    const previousId = await store.create(profileId, payloadWith('RC-KEEP-001', 'previous check'), new Date('2026-12-22T10:00:00Z'));

    // The insert succeeds and only THEN the pruner throws — the transaction
    // must roll the insert back, not leave a partial state behind.
    const failing = storeWithFailingPruner();
    await expect(
      failing.create(profileId, payloadWith('RC-LOST-001', 'must roll back'), new Date('2026-12-22T11:00:00Z')),
    ).rejects.toThrow('forced pruner failure');

    const rows = await prisma.reportCheck.findMany({ where: { profileId } });
    expect(rows).toHaveLength(1); // no rolled-back insert, no pruned survivor
    expect(rows[0]!.id).toBe(previousId);
    expect(parseStoredPayload(rows[0]!.findingsJson).findings[0]!.rule).toBe('RC-KEEP-001');
  });

  it('retention never crosses profiles — pruning A leaves B untouched', async () => {
    const a = await seedProfile('retention-a2');
    const b = await seedProfile('retention-b2');

    await store.create(a.profileId, payloadWith('RC-A-001', 'profile A check'), new Date('2026-12-22T10:00:00Z'));
    const bCheckId = await store.create(b.profileId, payloadWith('RC-B-001', 'profile B check'), new Date('2026-12-22T10:30:00Z'));

    // More checks on A: each prune must be scoped to A's profileId.
    await store.create(a.profileId, payloadWith('RC-A-002', 'profile A newer'), new Date('2026-12-22T11:00:00Z'));
    await store.create(a.profileId, payloadWith('RC-A-003', 'profile A newest'), new Date('2026-12-22T12:00:00Z'));

    const aRows = await prisma.reportCheck.findMany({ where: { profileId: a.profileId } });
    expect(aRows).toHaveLength(1);
    expect(parseStoredPayload(aRows[0]!.findingsJson).findings[0]!.rule).toBe('RC-A-003');

    // B's row is exactly the one B created — never pruned, never rewritten.
    const bRows = await prisma.reportCheck.findMany({ where: { profileId: b.profileId } });
    expect(bRows).toHaveLength(1);
    expect(bRows[0]!.id).toBe(bCheckId);
    expect(parseStoredPayload(bRows[0]!.findingsJson).findings[0]!.rule).toBe('RC-B-001');
  });

  it('concurrent same-profile writes settle to exactly one surviving check — the newest', async () => {
    const { profileId } = await seedProfile('concurrency-a');
    const previousId = await store.create(profileId, payloadWith('RC-PREV-001', 'previous check'), new Date('2026-12-22T10:00:00Z'));

    // Eight simultaneous writes to the SAME profile, all claiming the same
    // checkedAt instant (what concurrent service-layer calls look like).
    // "Newest" is the last-inserted row — the store's documented tiebreak
    // when checkedAt values collide. Without per-profile serialization this
    // race can interleave two pruners and leave ZERO rows (each deleteMany
    // removes the other's insert before its own lands last), or strand an
    // older insert; the lock must make both impossible.
    const WRITERS = 8;
    const sameInstant = new Date('2026-12-22T12:00:00Z');
    const settled: number[] = [];
    const results = await Promise.all(
      Array.from({ length: WRITERS }, (_, i) =>
        store
          .create(profileId, payloadWith(`RC-RACE-${String(i).padStart(3, '0')}`, `racing check ${i}`), sameInstant)
          .then((id) => {
            settled.push(i); // resolution order == commit completion order
            return { i, id };
          }),
      ),
    );
    expect(settled).toHaveLength(WRITERS);

    const rows = await prisma.reportCheck.findMany({ where: { profileId } });
    expect(rows).toHaveLength(1); // exactly one survivor — never zero, never two

    // The survivor is the check that committed LAST: the newest write, not
    // an arbitrary or older one. The seed check never survives a race.
    const lastCommitted = results[settled[settled.length - 1]!]!;
    expect(rows[0]!.id).toBe(lastCommitted.id);
    expect(rows[0]!.id).not.toBe(previousId);
    expect(parseStoredPayload(rows[0]!.findingsJson).findings[0]!.rule).toBe(`RC-RACE-${String(lastCommitted.i).padStart(3, '0')}`);

    // findLatest agrees: the one surviving row is the profile's latest check.
    const latest = await store.findLatest(profileId);
    expect(latest).toMatchObject({ id: rows[0]!.id, profileId });
  }, 30_000);

  it('concurrent writes to DIFFERENT profiles never interfere — both profiles keep their own check', async () => {
    const a = await seedProfile('concurrency-b');
    const b = await seedProfile('concurrency-c');

    // Interleave six simultaneous writes per profile in one Promise.all, so
    // A's prunes and B's prunes run overlapping in real time. A's lock is on
    // A's profile row, B's on B's — neither blocks nor deletes the other.
    const sameInstant = new Date('2026-12-22T13:00:00Z');
    const writes: Promise<unknown>[] = [];
    for (let i = 0; i < 6; i += 1) {
      writes.push(
        store.create(a.profileId, payloadWith(`RC-A-RACE-${i}`, `A racing ${i}`), sameInstant),
        store.create(b.profileId, payloadWith(`RC-B-RACE-${i}`, `B racing ${i}`), sameInstant),
      );
    }
    await Promise.all(writes);

    // Each profile settles to exactly one row, and that row's findings
    // belong to ITS profile's writers — A never pruned B's findings and
    // B never pruned A's (cross-profile isolation, provable via the rule).
    const aRows = await prisma.reportCheck.findMany({ where: { profileId: a.profileId } });
    const bRows = await prisma.reportCheck.findMany({ where: { profileId: b.profileId } });
    expect(aRows).toHaveLength(1);
    expect(bRows).toHaveLength(1);
    expect(parseStoredPayload(aRows[0]!.findingsJson).findings[0]!.rule).toMatch(/^RC-A-RACE-/);
    expect(parseStoredPayload(bRows[0]!.findingsJson).findings[0]!.rule).toMatch(/^RC-B-RACE-/);

    // Both profiles still have a check: neither profile's retention wiped
    // the other's history.
    expect(await store.findLatest(a.profileId)).toMatchObject({ profileId: a.profileId });
    expect(await store.findLatest(b.profileId)).toMatchObject({ profileId: b.profileId });
  }, 30_000);

  it('ownership re-derivation still rejects a foreign profileId', async () => {
    const { profileId, userId } = await seedProfile('retention-owner');

    const foreignProfile: ProfileRow = {
      id: profileId,
      userId: 'someone-else',
      source: 'USER_ENTERED',
      isCurrent: true,
      score: 720,
      scoreBand: 'GOOD',
      isThinFile: false,
      monthlyIncomePaise: null,
      createdAt: new Date('2026-12-01'),
      accounts: [],
      enquiries: [],
    };

    const result = await runReportCheck(store, userId, foreignProfile, minimalForm(), new Date('2026-12-22T10:00:00Z'));

    expect(result).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await prisma.reportCheck.findMany({ where: { profileId } })).toHaveLength(0);
  });

  /**
   * A store whose pruner always rejects: the tx client's deleteMany throws
   * AFTER the insert inside the same interactive transaction, forcing a
   * mid-transaction failure through the real code path.
   */
  function storeWithFailingPruner(): PrismaReportCheckStore {
    const sabotaged = new Proxy(prisma, {
      get(target, prop) {
        if (prop !== '$transaction') return Reflect.get(target, prop);
        return (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
          target.$transaction(async (tx) =>
            fn(
              new Proxy(tx, {
                get(txTarget, txProp) {
                  if (txProp !== 'reportCheck') return Reflect.get(txTarget, txProp);
                  return new Proxy(txTarget.reportCheck, {
                    get(model, modelProp) {
                      if (modelProp === 'deleteMany') {
                        return () => Promise.reject(new Error('forced pruner failure'));
                      }
                      return Reflect.get(model, modelProp);
                    },
                  });
                },
              }) as Prisma.TransactionClient,
            ),
          );
      },
    });
    return new PrismaReportCheckStore(sabotaged as unknown as PrismaClient);
  }

  /** Minimal valid form — the FORBIDDEN path rejects before the engine runs. */
  function minimalForm(): ReportCheckFormInput {
    return {
      reportFullName: 'Pavan Shinde',
      reportDateOfBirth: '1990-05-15',
      profileFullName: 'Pavan Shinde',
      profileDateOfBirth: '1990-05-15',
      accounts: [
        {
          id: 'A1',
          type: 'CREDIT_CARD',
          status: 'ACTIVE',
          lender: 'HDFC Bank',
          creditLimit: '150000',
          currentBalance: '45000',
          openedOn: '2022-03-10',
          closedOn: null,
        },
      ],
      payments: [],
    };
  }
});
