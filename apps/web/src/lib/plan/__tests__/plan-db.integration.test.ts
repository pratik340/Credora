import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaPlanStore } from '../plan-db';
import { ENGINE_VERSION } from '@credora/engine';

/**
 * PostgreSQL integration tests (P3a). The in-memory fake cannot prove real
 * concurrent-transaction semantics; these run the REAL PrismaPlanStore
 * against a real PostgreSQL database and are skipped unless
 * TEST_DATABASE_URL is set — the plain unit suite never touches a database.
 *
 * Covered here, per the locked decisions:
 * - racing plan regeneration yields exactly one active plan (locked decision 2)
 * - racing transitions of one item apply exactly once; DONE/SKIPPED terminal (decision 3)
 * - racing transitions of DIFFERENT items on one plan both apply and complete the plan
 * - a PAY_OVERDUE DONE resolves the underlying MISSED payments exactly once,
 *   atomically with the item transition (decisions 1 and 5)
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

database('PostgreSQL integration — plan store concurrency and atomicity', () => {
  const store = new PrismaPlanStore(prisma);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Child-first cleanup between tests. The auth integration suite shares
    // this database and creates AuthToken rows — nothing may reference a
    // user before deletion.
    await prisma.actionItem.deleteMany({});
    await prisma.actionPlan.deleteMany({});
    await prisma.profileSnapshot.deleteMany({});
    await prisma.reportCheck.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.account.deleteMany({});
    await prisma.creditProfile.deleteMany({});
    await prisma.authToken.deleteMany({});
    await prisma.user.deleteMany({});
  });

  async function seedProfileWithCard(source: 'USER_ENTERED' | 'DEMO' = 'USER_ENTERED'): Promise<{ profileId: string; cardId: string }> {
    const user = await prisma.user.create({ data: { email: `plan-${Date.now()}-${Math.random()}@credora-test.example`, passwordHash: 'seed-hash' } });
    const profile = await prisma.creditProfile.create({
      data: { userId: user.id, source, isCurrent: true, score: 720, scoreBand: 'GOOD' },
    });
    const card = await prisma.account.create({
      data: {
        profileId: profile.id,
        type: 'CREDIT_CARD',
        creditLimitPaise: 1_000_000n,
        currentBalancePaise: 800_000n,
        status: 'ACTIVE',
      },
    });
    return { profileId: profile.id, cardId: card.id };
  }

  async function seedMISSED(cardId: string, dueOn: Date): Promise<string> {
    const payment = await prisma.payment.create({
      data: { accountId: cardId, dueOn, status: 'MISSED', daysLate: 0 },
    });
    return payment.id;
  }

  /** Creates the two-item plan and returns its id, failing the test if nothing was created. */
  async function createPlanOrThrow(profileId: string, generatedAt = new Date()): Promise<string> {
    const { planId } = await store.createPlanSuperseding(profileId, generatedAt, ENGINE_VERSION, overdueItems());
    if (planId === null) throw new Error('expected a persisted plan');
    return planId;
  }

  function overdueItems() {
    return [
      { kind: 'PAY_OVERDUE' as const, priority: 1, expectedImpact: 'impact', rationale: 'rationale', payDownPaise: null, ruleId: 'ACT-001' },
      { kind: 'REDUCE_UTILIZATION' as const, priority: 2, expectedImpact: 'impact', rationale: 'rationale', payDownPaise: 500_000n, ruleId: 'ACT-002' },
    ];
  }

  it('racing regeneration leaves exactly one active plan and preserves history', async () => {
    const { profileId } = await seedProfileWithCard();

    const [a, b] = await Promise.all([
      store.createPlanSuperseding(profileId, new Date(), ENGINE_VERSION, overdueItems()),
      store.createPlanSuperseding(profileId, new Date(), ENGINE_VERSION, overdueItems()),
    ]);

    expect(a.planId).not.toBeNull();
    expect(b.planId).not.toBeNull();
    const all = await prisma.actionPlan.findMany({ where: { profileId } });
    expect(all).toHaveLength(2);
    const active = all.filter((plan) => plan.status === 'SUGGESTED' || plan.status === 'IN_PROGRESS');
    expect(active).toHaveLength(1); // exactly one active plan under a real race
    const dismissed = all.filter((plan) => plan.status === 'DISMISSED');
    expect(dismissed).toHaveLength(1);
    const dismissedItems = await prisma.actionItem.findMany({ where: { planId: dismissed[0]!.id } });
    expect(dismissedItems).toHaveLength(2); // history preserved untouched
  });

  it('racing transitions of one item apply exactly once', async () => {
    const { profileId } = await seedProfileWithCard();
    const planId = await createPlanOrThrow(profileId);
    const item = (await prisma.actionItem.findFirst({ where: { planId, kind: 'PAY_OVERDUE' } }))!;

    const now = new Date('2026-12-22T11:30:00Z');
    const later = new Date('2026-12-22T12:00:00Z');
    const [a, b] = await Promise.all([
      store.transitionItem(item.id, 'DONE', now, false),
      store.transitionItem(item.id, 'SKIPPED', later, false),
    ]);

    const outcomes = [a, b];
    const applied = outcomes.filter((outcome) => outcome.ok);
    expect(applied).toHaveLength(1); // exactly one transaction won
    const winner = applied[0]!;
    if (!winner.ok) throw new Error('unreachable: winner is the applied outcome');

    const refreshed = await prisma.actionItem.findUnique({ where: { id: item.id } });
    // Terminal: the loser did not overwrite the winner's resolution.
    expect(refreshed?.status).toBe(winner.status);
    expect(refreshed?.resolvedAt?.getTime()).toBe(winner.resolvedAt.getTime());
  });

  it('racing transitions of DIFFERENT items on one plan both apply and complete the plan', async () => {
    const { profileId } = await seedProfileWithCard();
    const planId = await createPlanOrThrow(profileId);
    const items = await prisma.actionItem.findMany({ where: { planId } });

    const now = new Date('2026-12-22T11:30:00Z');
    const [a, b] = await Promise.all([
      store.transitionItem(items[0]!.id, 'DONE', now, false),
      store.transitionItem(items[1]!.id, 'DONE', now, false),
    ]);

    expect(a.ok && b.ok).toBe(true); // both applied — no stale PENDING count blocked either
    const plan = await prisma.actionPlan.findUnique({ where: { id: planId } });
    expect(plan?.status).toBe('COMPLETED');
    const pending = await prisma.actionItem.count({ where: { planId, status: 'PENDING' } });
    expect(pending).toBe(0);
  });

  it('a PAY_OVERDUE DONE resolves the underlying MISSED payments exactly once, atomically', async () => {
    const { profileId, cardId } = await seedProfileWithCard();
    await seedMISSED(cardId, new Date('2026-11-01'));
    await seedMISSED(cardId, new Date('2026-12-01'));
    const planId = await createPlanOrThrow(profileId);
    const item = (await prisma.actionItem.findFirst({ where: { planId, kind: 'PAY_OVERDUE' } }))!;

    const now = new Date('2026-12-22T11:30:00Z');
    const [a, b] = await Promise.all([
      store.transitionItem(item.id, 'DONE', now, true),
      store.transitionItem(item.id, 'SKIPPED', now, true),
    ]);

    const applied = [a, b].filter((outcome) => outcome.ok);
    expect(applied).toHaveLength(1);
    const winner = applied[0]!;
    if (!winner.ok) throw new Error('unreachable: winner is the applied outcome');
    // The item transition and the payment resolution committed together.
    expect(winner.resolvedPayments).toBe(2);

    const payments = await prisma.payment.findMany({ where: { accountId: cardId }, orderBy: { dueOn: 'asc' } });
    expect(payments.every((payment) => payment.resolvedAt?.getTime() === now.getTime())).toBe(true);
    expect(payments.every((payment) => payment.status === 'MISSED')).toBe(true); // history preserved
  });

  it('an empty generation supersedes: prior active plans dismissed, nothing created', async () => {
    const { profileId } = await seedProfileWithCard();
    await store.createPlanSuperseding(profileId, new Date(), ENGINE_VERSION, overdueItems());

    const { planId } = await store.createPlanSuperseding(profileId, new Date(), ENGINE_VERSION, []);

    expect(planId).toBeNull();
    const all = await prisma.actionPlan.findMany({ where: { profileId } });
    expect(all.every((plan) => plan.status === 'DISMISSED')).toBe(true);
    const active = all.filter((plan) => plan.status === 'SUGGESTED' || plan.status === 'IN_PROGRESS');
    expect(active).toHaveLength(0);
  });

  it('resolves by the persisted generatedAt — a payment due after asOf but before record creation is NOT resolved', async () => {
    // generatedAt (asOf) = 2026-12-15; the plan row is created at the real
    // current time — later. The 2026-12-20 payment sits between the two: it
    // was eligible under a createdAt cutoff, never under the plan's asOf.
    const asOf = new Date('2026-12-15T10:00:00Z');
    const { profileId, cardId } = await seedProfileWithCard();
    await seedMISSED(cardId, new Date('2026-12-01')); // ≤ asOf — outstanding at generation
    await seedMISSED(cardId, new Date('2026-12-20')); // > asOf — after generation
    const planId = await createPlanOrThrow(profileId, asOf);

    const plan = await prisma.actionPlan.findUnique({ where: { id: planId } });
    expect(plan?.generatedAt.getTime()).toBe(asOf.getTime()); // persisted exactly
    expect(plan!.createdAt.getTime()).toBeGreaterThan(asOf.getTime()); // the two clocks genuinely differ

    const item = (await prisma.actionItem.findFirst({ where: { planId, kind: 'PAY_OVERDUE' } }))!;
    const outcome = await store.transitionItem(item.id, 'DONE', new Date('2026-12-22T11:00:00Z'), true);
    expect(outcome.ok && outcome.resolvedPayments === 1).toBe(true); // only the ≤ asOf payment

    const payments = await prisma.payment.findMany({ where: { accountId: cardId }, orderBy: { dueOn: 'asc' } });
    expect(payments[0]!.resolvedAt?.getTime()).toBe(new Date('2026-12-22T11:00:00Z').getTime()); // due 12-01 ≤ asOf
    expect(payments[1]!.resolvedAt).toBeNull(); // due 12-20 > asOf — left for the next plan
    expect(payments.every((payment) => payment.status === 'MISSED')).toBe(true); // status history preserved
  });

  it('after the doneAt drop, items persist resolvedAt and round-trip a fork copy without doneAt', async () => {
    // The 20261223160649 migration dropped ActionItem.doneAt; resolvedAt is
    // the single resolution timestamp. Prove the post-migration contract on
    // the real schema: no doneAt column, resolvedAt semantics intact, and
    // the DEMO fork's plan copy round-trips without it.
    const columns = await prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'ActionItem'`;
    expect(columns.map((c) => c.column_name).sort()).toEqual(
      ['expectedImpact', 'id', 'kind', 'payDownPaise', 'planId', 'priority', 'rationale', 'resolvedAt', 'ruleId', 'status'].sort(),
    );

    const { profileId } = await seedProfileWithCard();
    const asOf = new Date('2026-12-15T10:00:00Z');
    const planId = await createPlanOrThrow(profileId, asOf);
    const item = (await prisma.actionItem.findFirst({ where: { planId, kind: 'PAY_OVERDUE' } }))!;

    const now = new Date('2026-12-22T11:30:00Z');
    const outcome = await store.transitionItem(item.id, 'DONE', now, false);
    expect(outcome.ok).toBe(true);

    // resolvedAt persists; the DEMO-firewall fork copies the active plan WITH
    // its progress — the resolution timestamp round-trips through the copy
    // and no doneAt exists on any row. (forkAndCreatePlan then supersedes
    // that copy with the fork's new SUGGESTED plan, so the copy sits at
    // DISMISSED — located by its DONE item, not by plan status.)
    const { forkId } = await store.forkAndCreatePlan(profileId, asOf, ENGINE_VERSION, overdueItems());
    const copiedItem = await prisma.actionItem.findFirstOrThrow({
      where: { status: 'DONE', plan: { profileId: forkId } },
    });
    expect(copiedItem.kind).toBe('PAY_OVERDUE');
    expect(copiedItem.resolvedAt?.getTime()).toBe(now.getTime()); // progress round-tripped through the fork copy
    expect('doneAt' in copiedItem).toBe(false);
    const original = (await store.findLatestPlan(profileId))!.items.find((candidate) => candidate.id === item.id)!;
    expect(original.resolvedAt?.getTime()).toBe(now.getTime());
    expect('doneAt' in original).toBe(false);
  });

  it('a DEMO fork preserves the plan’s generatedAt and resolution on the fork uses it', async () => {
    const asOf = new Date('2026-12-15T10:00:00Z');
    const { profileId, cardId } = await seedProfileWithCard('DEMO');
    await seedMISSED(cardId, new Date('2026-12-01'));
    await seedMISSED(cardId, new Date('2026-12-20'));
    const planId = await createPlanOrThrow(profileId, asOf);

    const item = (await prisma.actionItem.findFirst({ where: { planId, kind: 'PAY_OVERDUE' } }))!;
    const { forkId, outcome } = await store.forkAndTransitionItem(
      profileId,
      item.id,
      'DONE',
      new Date('2026-12-22T11:00:00Z'),
      true,
    );
    expect(outcome.ok && outcome.resolvedPayments === 1).toBe(true);

    // The fork's copied plan carries the EXACT generation timestamp.
    const forkPlan = await prisma.actionPlan.findFirst({ where: { profileId: forkId, status: 'IN_PROGRESS' } });
    expect(forkPlan?.generatedAt.getTime()).toBe(asOf.getTime());

    // Resolution landed on the fork's payment copies only — the DEMO
    // original's data is untouched.
    const forkPayments = await prisma.payment.findMany({ where: { account: { profileId: forkId } }, orderBy: { dueOn: 'asc' } });
    expect(forkPayments[0]!.resolvedAt?.getTime()).toBe(new Date('2026-12-22T11:00:00Z').getTime()); // ≤ asOf
    expect(forkPayments[1]!.resolvedAt).toBeNull(); // > asOf
    const originalPayments = await prisma.payment.findMany({ where: { account: { profileId } } });
    expect(originalPayments.every((payment) => payment.resolvedAt === null)).toBe(true);
  });
});
