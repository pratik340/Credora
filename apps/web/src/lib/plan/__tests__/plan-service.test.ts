import { beforeEach, describe, expect, it } from 'vitest';
import { actionPlan, DEFAULT_RULES, ENGINE_VERSION } from '@credora/engine';
import { deriveEnquiryBurst, deriveOutstandingObligations, generatePlan, transitionItem, dismissPlan } from '../service';
import { InMemoryPlanStore } from './fake-plan-store';
import { InMemoryProfileStore } from '../../profile/__tests__/fake-store';
import type { PlanRow, PlanItemRow } from '../types';
import type { ProfileRow, PaymentRow, AccountRow } from '../../profile/types';

/**
 * Service-layer tests for P3a: generation determinism, atomic supersession,
 * terminal item lifecycle with exact timestamps, ownership re-derivation,
 * the DEMO fork + copied-plan transition, and the completion → next-analysis
 * contract. The genuine concurrent-transaction guarantees are proven against
 * real PostgreSQL in plan-db.integration.test.ts.
 */

const asOf = new Date('2026-12-22T10:00:00Z');
const now = new Date('2026-12-22T11:30:00Z');
const later = new Date('2026-12-22T12:00:00Z');

const userA = 'user_a';
const userB = 'user_b';

const profileStore = new InMemoryProfileStore();
const store = new InMemoryPlanStore(profileStore);

/** USER_ENTERED profile: one maxed-ish card (80% utilization) + one unresolved MISSED payment. */
function seedProfile(userId: string, profileId = 'profile_1', source: ProfileRow['source'] = 'USER_ENTERED'): ProfileRow {
  const payment: PaymentRow = {
    id: 'payment_1',
    accountId: 'card_1',
    dueOn: new Date('2026-11-01'),
    status: 'MISSED',
    daysLate: 0,
    amountPaise: null,
    reportedOn: null,
    resolvedAt: null,
  };
  const card: AccountRow = {
    id: 'card_1',
    profileId,
    type: 'CREDIT_CARD',
    lender: 'Sample Bank',
    creditLimitPaise: 1_000_000n,
    currentBalancePaise: 800_000n,
    openedOn: new Date('2022-01-01'),
    tenureMonths: null,
    monthlyEmiPaise: null,
    status: 'ACTIVE',
    statusChangedOn: null,
    payments: [payment],
  };
  const profile: ProfileRow = {
    id: profileId,
    userId,
    source,
    isCurrent: true,
    score: 720,
    scoreBand: 'GOOD',
    isThinFile: false,
    monthlyIncomePaise: null,
    createdAt: new Date('2026-12-01'),
    accounts: [card],
    enquiries: [],
  };
  profileStore.profiles.set(profileId, profile);
  return profile;
}

let seededItemCounter = 0;
function seedPlan(profileId: string, status: PlanRow['status'], items: Partial<PlanItemRow>[]): PlanRow {
  const planId = `plan_seed_${store.plans.size + 1}`;
  const plan: PlanRow = {
    id: planId,
    profileId,
    status,
    engineVersion: ENGINE_VERSION,
    generatedAt: new Date('2026-12-10T09:00:00Z'),
    createdAt: new Date('2026-12-10T09:00:00Z'),
    items: items.map((item) => ({
      id: `item_seed_${++seededItemCounter}`,
      planId,
      kind: 'PAY_OVERDUE',
      priority: 1,
      expectedImpact: 'seeded impact',
      rationale: 'seeded rationale',
      status: 'PENDING',
      doneAt: null,
      resolvedAt: null,
      payDownPaise: null,
      ruleId: 'ACT-001',
      ...item,
    })),
  };
  store.plans.set(plan.id, plan);
  return plan;
}

beforeEach(() => {
  profileStore.profiles.clear();
  store.plans.clear();
});

async function generateFor(profile: ProfileRow) {
  return generatePlan(store, profile.userId, profile, asOf);
}

describe('generatePlan', () => {
  it('persists the engine output verbatim: kinds, priorities, exact pay-down, rule links', async () => {
    const profile = seedProfile(userA);
    const result = await generateFor(profile);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.forked).toBe(false);
    expect(result.value.itemCount).toBe(2);
    const plan = await store.findActivePlan(profile.id);
    expect(plan?.status).toBe('SUGGESTED');
    expect(plan?.engineVersion).toBe(ENGINE_VERSION);
    expect(plan?.items.map((item) => [item.kind, item.priority])).toEqual([
      ['PAY_OVERDUE', 1],
      ['REDUCE_UTILIZATION', 2],
    ]);

    // payDownPaise: balance 800000 − ceil(0.30 × 1000000) = 500000 paise, exact BigInt.
    const reduce = plan?.items.find((item) => item.kind === 'REDUCE_UTILIZATION');
    expect(reduce?.payDownPaise).toBe(500_000n);

    // Wording is the engine's, verbatim — never rewritten, never a promised delta.
    const enginePlan = actionPlan(
      profile.accounts.map((account) => ({
        id: account.id,
        type: account.type,
        creditLimitPaise: account.creditLimitPaise,
        currentBalancePaise: account.currentBalancePaise,
        status: account.status,
        openedOn: account.openedOn?.toISOString() ?? null,
        statusChangeOn: account.statusChangedOn?.toISOString() ?? null,
      })),
      deriveOutstandingObligations(profile, asOf),
      false,
      asOf.toISOString(),
      DEFAULT_RULES,
    );
    expect(plan?.items.map((item) => item.rationale)).toEqual(enginePlan.items.map((item) => item.rationale));
    expect(plan?.items.map((item) => item.expectedImpact)).toEqual(enginePlan.items.map((item) => item.expectedImpact));
  });

  it('links every persisted item to a rule that exists in the engine trace', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = await store.findActivePlan(profile.id);
    const traceRules = new Set(
      actionPlan(
        profile.accounts.map((account) => ({
          id: account.id,
          type: account.type,
          creditLimitPaise: account.creditLimitPaise,
          currentBalancePaise: account.currentBalancePaise,
        })),
        deriveOutstandingObligations(profile, asOf),
        false,
        asOf.toISOString(),
        DEFAULT_RULES,
      ).trace.map((entry) => entry.rule),
    );
    for (const item of plan?.items ?? []) {
      expect(item.ruleId).not.toBeNull();
      expect(traceRules.has(item.ruleId!)).toBe(true);
    }
  });

  it('is deterministic: identical profiles produce identical persisted items', async () => {
    const a = seedProfile(userA, 'profile_a');
    const b = seedProfile(userA, 'profile_b');
    await generateFor(a);
    await generateFor(b);
    const planA = await store.findActivePlan(a.id);
    const planB = await store.findActivePlan(b.id);
    const shape = (plan: PlanRow | null) =>
      plan?.items.map((item) => ({
        kind: item.kind,
        priority: item.priority,
        expectedImpact: item.expectedImpact,
        rationale: item.rationale,
        payDownPaise: item.payDownPaise,
        ruleId: item.ruleId,
        status: item.status,
      }));
    expect(shape(planA)).toEqual(shape(planB));
  });

  it('supersedes: exactly one active plan, the replaced one dismissed with history preserved', async () => {
    const profile = seedProfile(userA);
    const first = await generateFor(profile);
    const second = await generateFor(profile);
    expect(first.ok && second.ok).toBe(true);

    const active = await store.findActivePlan(profile.id);
    expect(active?.id).toBe((second as { value: { planId: string } }).value.planId);
    const all = [...store.plans.values()].filter((plan) => plan.profileId === profile.id);
    expect(all).toHaveLength(2);
    const dismissed = all.filter((plan) => plan.status === 'DISMISSED');
    expect(dismissed).toHaveLength(1);
    // History preserved: the dismissed plan keeps its items untouched.
    expect(dismissed[0]?.items).toHaveLength(2);
    expect(dismissed[0]?.items.every((item) => item.status === 'PENDING')).toBe(true);
  });

  it('leaves exactly one active plan under racing generation (Promise.all ×2)', async () => {
    const profile = seedProfile(userA);
    // The fake serializes writes on its queue, mirroring the real store's
    // FOR UPDATE serialization; the true concurrent-transaction proof is the
    // PostgreSQL integration test.
    const [first, second] = await Promise.all([
      generateFor(profile),
      generateFor(profile),
    ]);
    expect(first.ok && second.ok).toBe(true);
    const active = [...store.plans.values()].filter(
      (plan) => plan.profileId === profile.id && (plan.status === 'SUGGESTED' || plan.status === 'IN_PROGRESS'),
    );
    expect(active).toHaveLength(1);
    expect([...store.plans.values()].filter((plan) => plan.profileId === profile.id)).toHaveLength(2);
  });

  it('persists nothing for a healthy profile but still supersedes the prior plan', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    // Clear the overdue and pay the balance down: the profile becomes healthy.
    const healthy = profileStore.profiles.get(profile.id)!;
    healthy.accounts[0]!.currentBalancePaise = 100_000n;
    healthy.accounts[0]!.payments = [];

    const result = await generateFor(healthy);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.planId).toBeNull();
    expect(result.value.itemCount).toBe(0);
    expect([...store.plans.values()].some((plan) => plan.status === 'SUGGESTED' || plan.status === 'IN_PROGRESS')).toBe(false);
    expect([...store.plans.values()].every((plan) => plan.status === 'DISMISSED')).toBe(true);
  });

  it('generates for a new-to-credit / thin-file profile (action rules are history-agnostic)', async () => {
    const profile = seedProfile(userA);
    profile.isThinFile = true;
    const result = await generateFor(profile);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.itemCount).toBe(2); // overdue + utilization guidance still applies
  });

  it('fires AVOID_NEW_CREDIT on a real burst and not on grouped rate-shopping', async () => {
    const burstProfile = seedProfile(userA);
    burstProfile.enquiries = [1, 2, 3].map((n) => ({
      id: `enq_${n}`,
      profileId: burstProfile.id,
      requestedOn: new Date(`2026-12-0${n}`),
      purpose: 'CREDIT_CARD' as const,
      lender: null,
    }));
    const burstResult = await generateFor(burstProfile);
    const burstPlan = await store.findActivePlan(burstProfile.id);
    expect(burstPlan?.items.some((item) => item.kind === 'AVOID_NEW_CREDIT')).toBe(true);
    expect(burstResult.ok).toBe(true);

    store.plans.clear();
    const shoppingProfile = seedProfile(userA);
    // Five home-loan pulls within 10 days: ONE shopping event — no burst.
    shoppingProfile.enquiries = [1, 3, 5, 7, 9].map((day) => ({
      id: `enq_${day}`,
      profileId: shoppingProfile.id,
      requestedOn: new Date(`2026-12-${String(day).padStart(2, '0')}`),
      purpose: 'HOME_LOAN' as const,
      lender: null,
    }));
    await generateFor(shoppingProfile);
    const shoppingPlan = await store.findActivePlan(shoppingProfile.id);
    expect(shoppingPlan?.items.some((item) => item.kind === 'AVOID_NEW_CREDIT')).toBe(false);
  });

  it('rejects another user generating on a profile that is not theirs', async () => {
    const profile = seedProfile(userA);
    const result = await generatePlan(store, userB, profile, asOf);
    expect(result).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(store.plans.size).toBe(0);
  });
});

describe('transitionItem — lifecycle and timestamps', () => {
  it('resolves with the exact caller timestamp and moves SUGGESTED → IN_PROGRESS', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;
    const overdueItem = plan.items.find((item) => item.kind === 'PAY_OVERDUE')!;

    const result = await transitionItem(store, userA, overdueItem.id, 'DONE', now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.resolvedAt.getTime()).toBe(now.getTime());
    expect(result.value.planStatus).toBe('IN_PROGRESS');
    expect(result.value.forked).toBe(false);

    const resolved = (await store.findActivePlan(profile.id))!.items.find((item) => item.id === overdueItem.id)!;
    expect(resolved.status).toBe('DONE');
    expect(resolved.resolvedAt?.getTime()).toBe(now.getTime());
    expect(resolved.doneAt).toBeNull(); // doneAt is no longer written
  });

  it('completes the plan when no PENDING item remains', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;

    for (const item of plan.items) {
      const result = await transitionItem(store, userA, item.id, 'DONE', now);
      expect(result.ok).toBe(true);
    }
    const completed = await store.findActivePlan(profile.id);
    expect(completed).toBeNull(); // no longer active
    const all = [...store.plans.values()].filter((candidate) => candidate.profileId === profile.id);
    expect(all.some((plan2) => plan2.status === 'COMPLETED')).toBe(true);
  });

  it('makes DONE and SKIPPED terminal: a second transition fails without mutating', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;
    const overdueItem = plan.items.find((item) => item.kind === 'PAY_OVERDUE')!;

    await transitionItem(store, userA, overdueItem.id, 'DONE', now);
    const again = await transitionItem(store, userA, overdueItem.id, 'SKIPPED', later);
    expect(again).toEqual({ ok: false, code: 'ITEM_NOT_PENDING' });

    const resolved = (await store.findActivePlan(profile.id))!.items.find((item) => item.id === overdueItem.id)!;
    expect(resolved.status).toBe('DONE');
    expect(resolved.resolvedAt?.getTime()).toBe(now.getTime()); // untouched by the failed attempt
  });

  it('refuses to transition an item on a plan that is not active', async () => {
    const profile = seedProfile(userA);
    const seeded = seedPlan(profile.id, 'COMPLETED', [{}]);
    const result = await transitionItem(store, userA, seeded.items[0]!.id, 'DONE', now);
    expect(result).toEqual({ ok: false, code: 'PLAN_NOT_ACTIVE' });
  });

  it('re-derives ownership: another user cannot resolve or even see the item as theirs', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;

    const forbidden = await transitionItem(store, userB, plan.items[0]!.id, 'DONE', now);
    expect(forbidden).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect((await store.findActivePlan(profile.id))!.items[0]!.status).toBe('PENDING');

    const missing = await transitionItem(store, userA, 'no_such_item', 'DONE', now);
    expect(missing).toEqual({ ok: false, code: 'NOT_FOUND' });
  });
});

describe('dismissPlan', () => {
  it('dismisses an active plan and reports idempotence afterwards', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;

    const first = await dismissPlan(store, userA, plan.id);
    expect(first).toEqual({ ok: true, value: { forked: false, profileId: profile.id, applied: true } });

    const second = await dismissPlan(store, userA, plan.id);
    expect(second).toEqual({ ok: true, value: { forked: false, profileId: profile.id, applied: false } });
    expect(await store.findActivePlan(profile.id)).toBeNull();
  });

  it('re-derives ownership and preserves item history on dismissal', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;

    const forbidden = await dismissPlan(store, userB, plan.id);
    expect(forbidden).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect((await store.findActivePlan(profile.id))?.status).toBe('SUGGESTED');

    await dismissPlan(store, userA, plan.id);
    const dismissed = [...store.plans.values()].find((candidate) => candidate.id === plan.id)!;
    expect(dismissed.items).toHaveLength(2); // items untouched
  });
});

describe('completion → next analysis (locked decision 5)', () => {
  it('PAY_OVERDUE DONE resolves the underlying MISSED payments explicitly, so the next plan stops flagging them', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;
    const overdueItem = plan.items.find((item) => item.kind === 'PAY_OVERDUE')!;

    const result = await transitionItem(store, userA, overdueItem.id, 'DONE', now);
    expect(result.ok && result.value.resolvedPaymentCount === 1).toBe(true);

    // History preserved: the payment is still MISSED; only resolvedAt was set.
    const payment = profileStore.profiles.get(profile.id)!.accounts[0]!.payments[0]!;
    expect(payment.status).toBe('MISSED');
    expect(payment.resolvedAt?.getTime()).toBe(now.getTime());

    // Next analysis: no outstanding obligation ⇒ no PAY_OVERDUE item.
    await generateFor(profile);
    const next = (await store.findActivePlan(profile.id))!;
    expect(next.items.some((item) => item.kind === 'PAY_OVERDUE')).toBe(false);
    expect(next.items.some((item) => item.kind === 'REDUCE_UTILIZATION')).toBe(true);
  });

  it('a MISSED payment due after plan generation is NOT resolved by that plan\u2019s DONE', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;
    const overdueItem = plan.items.find((item) => item.kind === 'PAY_OVERDUE')!;

    // A NEW missed installment appears after the plan was generated.
    const account = profileStore.profiles.get(profile.id)!.accounts[0]!;
    account.payments.push({
      id: 'payment_new',
      accountId: account.id,
      dueOn: new Date('2027-06-01'),
      status: 'MISSED',
      daysLate: 0,
      amountPaise: null,
      reportedOn: null,
      resolvedAt: null,
    });

    const result = await transitionItem(store, userA, overdueItem.id, 'DONE', now);
    expect(result.ok && result.value.resolvedPaymentCount === 1).toBe(true); // only the generation-time obligation

    const newPayment = profileStore.profiles.get(profile.id)!.accounts[0]!.payments[1]!;
    expect(newPayment.resolvedAt).toBeNull();

    // Next generation (at a later asOf, when the new installment is past due)
    // still flags the remaining outstanding obligation.
    await generatePlan(store, userA, profile, new Date('2027-07-01'));
    const next = (await store.findActivePlan(profile.id))!;
    expect(next.items.some((item) => item.kind === 'PAY_OVERDUE')).toBe(true);
  });

  it('persists the exact generation asOf as generatedAt — never conflated with record creation', async () => {
    const profile = seedProfile(userA);
    const generationAsOf = new Date('2026-12-01T08:00:00Z');
    await generatePlan(store, userA, profile, generationAsOf);

    const plan = (await store.findActivePlan(profile.id))!;
    // The persisted generatedAt is exactly the asOf the service derived with;
    // createdAt is the record-creation clock — a different instant.
    expect(plan.generatedAt.getTime()).toBe(generationAsOf.getTime());
    expect(plan.createdAt.getTime()).not.toBe(generationAsOf.getTime());
  });

  it('resolution uses generatedAt: a payment due after asOf but before record creation is NOT resolved', async () => {
    const profile = seedProfile(userA);
    // generatedAt = 2026-12-01; the fake's record-creation clock is the real
    // current time (weeks later). A payment due between the two is eligible
    // under a createdAt cutoff but NOT under the plan's actual asOf.
    const generationAsOf = new Date('2026-12-01T08:00:00Z');
    const account = profileStore.profiles.get(profile.id)!.accounts[0]!;
    account.payments.push({
      id: 'payment_after_asof',
      accountId: account.id,
      dueOn: new Date('2026-12-10'),
      status: 'MISSED',
      daysLate: 0,
      amountPaise: null,
      reportedOn: null,
      resolvedAt: null,
    });

    await generatePlan(store, userA, profile, generationAsOf);
    const plan = (await store.findActivePlan(profile.id))!;
    expect(plan.createdAt.getTime()).toBeGreaterThan(new Date('2026-12-10').getTime()); // record created after the payment fell due
    const overdueItem = plan.items.find((item) => item.kind === 'PAY_OVERDUE')!;

    const result = await transitionItem(store, userA, overdueItem.id, 'DONE', now);
    expect(result.ok && result.value.resolvedPaymentCount === 1).toBe(true); // only the ≤ asOf payment
    expect(account.payments[1]!.resolvedAt).toBeNull(); // due after asOf — left for the next plan
    expect(account.payments[0]!.resolvedAt?.getTime()).toBe(now.getTime()); // the generation-time obligation
  });

  it('SKIPPED never resolves anything — the obligation stays outstanding', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;
    const overdueItem = plan.items.find((item) => item.kind === 'PAY_OVERDUE')!;

    const result = await transitionItem(store, userA, overdueItem.id, 'SKIPPED', now);
    expect(result.ok).toBe(true);

    const payment = profileStore.profiles.get(profile.id)!.accounts[0]!.payments[0]!;
    expect(payment.resolvedAt).toBeNull();

    await generateFor(profile);
    const next = (await store.findActivePlan(profile.id))!;
    expect(next.items.some((item) => item.kind === 'PAY_OVERDUE')).toBe(true);
  });

  it('REDUCE_UTILIZATION DONE writes no data — the next plan still fires until balances actually change', async () => {
    const profile = seedProfile(userA);
    await generateFor(profile);
    const plan = (await store.findActivePlan(profile.id))!;
    const reduceItem = plan.items.find((item) => item.kind === 'REDUCE_UTILIZATION')!;

    const result = await transitionItem(store, userA, reduceItem.id, 'DONE', now);
    expect(result.ok && result.value.resolvedPaymentCount === 0).toBe(true);
    expect(profileStore.profiles.get(profile.id)!.accounts[0]!.currentBalancePaise).toBe(800_000n);

    await generateFor(profile);
    const next = (await store.findActivePlan(profile.id))!;
    const nextReduce = next.items.find((item) => item.kind === 'REDUCE_UTILIZATION');
    expect(nextReduce?.payDownPaise).toBe(500_000n); // same pay-down until the user edits balances
  });
});

describe('DEMO isolation — fork, never regenerate', () => {
  it('transitioning a DEMO plan item forks, resolves the copy, and leaves the original untouched', async () => {
    const demo = seedProfile(userA, 'demo_profile_1', 'DEMO');
    // Generation on a DEMO profile forks; the new plan lands on the fork.
    const generated = await generateFor(demo);
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const forkId = generated.value.profileId;

    // Sanity: the fork is USER_ENTERED and current; the original is not current.
    const fork = profileStore.profiles.get(forkId)!;
    expect(fork.source).toBe('USER_ENTERED');
    expect(fork.isCurrent).toBe(true);
    expect(profileStore.profiles.get('demo_profile_1')!.isCurrent).toBe(false);

    // The DEMO original has no plan rows touched by the generation.
    expect([...store.plans.values()].some((plan) => plan.profileId === 'demo_profile_1')).toBe(false);

    // Transition the FORK's active plan item (normal USER_ENTERED path).
    const forkPlan = (await store.findActivePlan(forkId))!;
    const overdueItem = forkPlan.items.find((item) => item.kind === 'PAY_OVERDUE')!;
    const result = await transitionItem(store, userA, overdueItem.id, 'DONE', now);
    expect(result.ok && result.value.forked === false).toBe(true);

    // The fork's payment copy was resolved; the original's was not.
    expect(fork.accounts[0]!.payments[0]!.resolvedAt?.getTime()).toBe(now.getTime());
    expect(profileStore.profiles.get('demo_profile_1')!.accounts[0]!.payments[0]!.resolvedAt).toBeNull();
    expect(profileStore.profiles.get('demo_profile_1')!.accounts[0]!.payments[0]!.status).toBe('MISSED');
  });

  it('transitioning an item on the DEMO original itself forks and resolves only the fork\u2019s copy', async () => {
    // Seed a DEMO profile WITH an existing active plan (as the seeder/dashboard would have it).
    const demo = seedProfile(userA, 'demo_original', 'DEMO');
    const demoPlan = seedPlan('demo_original', 'SUGGESTED', [
      { kind: 'PAY_OVERDUE', priority: 1 },
      { kind: 'REDUCE_UTILIZATION', priority: 2, payDownPaise: 500_000n, ruleId: 'ACT-002' },
    ]);
    const originalOverdue = demoPlan.items.find((item) => item.kind === 'PAY_OVERDUE')!;

    const result = await transitionItem(store, userA, originalOverdue.id, 'DONE', now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.forked).toBe(true);

    // Original: plan + items exactly as seeded, payment unresolved.
    const originalAfter = store.plans.get(demoPlan.id)!;
    expect(originalAfter.status).toBe('SUGGESTED');
    expect(originalAfter.items.find((item) => item.kind === 'PAY_OVERDUE')!.status).toBe('PENDING');
    expect(demo.accounts[0]!.payments[0]!.resolvedAt).toBeNull();

    // Fork: copied plan with progress carried and the transition applied.
    const fork = profileStore.profiles.get(result.value.profileId)!;
    expect(fork.source).toBe('USER_ENTERED');
    expect(fork.isCurrent).toBe(true);
    const forkPlan = (await store.findActivePlan(fork.id))!;
    expect(forkPlan.id).not.toBe(demoPlan.id);
    // The copy preserves the plan's generatedAt (the resolution anchor) — its
    // own createdAt is the fork moment, a new record's creation time.
    expect(forkPlan.generatedAt.getTime()).toBe(demoPlan.generatedAt.getTime());
    expect(forkPlan.createdAt.getTime()).not.toBe(demoPlan.createdAt.getTime());
    expect(forkPlan.items.find((item) => item.kind === 'PAY_OVERDUE')!.status).toBe('DONE');
    expect(forkPlan.items.find((item) => item.kind === 'REDUCE_UTILIZATION')!.status).toBe('PENDING'); // progress carried
    expect(fork.accounts[0]!.payments[0]!.resolvedAt?.getTime()).toBe(now.getTime());
    expect(result.value.resolvedPaymentCount).toBe(1); // resolved on the fork's copy only
  });

  it('a DEMO fork carries DONE/SKIPPED progress — never regenerated', async () => {
    seedProfile(userA, 'demo_progress', 'DEMO');
    const demoPlan = seedPlan('demo_progress', 'IN_PROGRESS', [
      { kind: 'PAY_OVERDUE', priority: 1, status: 'DONE', resolvedAt: new Date('2026-12-15') },
      { kind: 'REDUCE_UTILIZATION', priority: 2, payDownPaise: 500_000n, ruleId: 'ACT-002' },
    ]);
    const pendingItem = demoPlan.items.find((item) => item.kind === 'REDUCE_UTILIZATION')!;

    const result = await transitionItem(store, userA, pendingItem.id, 'SKIPPED', now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // The original still shows DONE + PENDING.
    const originalAfter = store.plans.get(demoPlan.id)!;
    expect(originalAfter.status).toBe('IN_PROGRESS');
    expect(originalAfter.items.map((item) => item.status)).toEqual(['DONE', 'PENDING']);

    // The fork carries the DONE item as DONE (copied, not regenerated) plus the new SKIPPED.
    // The copied plan is now COMPLETED (no PENDING left) — read it by profile, not by active status.
    const forkPlans = [...store.plans.values()].filter((plan) => plan.profileId === result.value.profileId);
    expect(forkPlans).toHaveLength(1);
    const forkPlan = forkPlans[0]!;
    expect(forkPlan.status).toBe('COMPLETED');
    expect(forkPlan.items.map((item) => item.status)).toEqual(['DONE', 'SKIPPED']);
    expect(forkPlan.items[0]!.resolvedAt?.getTime()).toBe(new Date('2026-12-15').getTime());
  });

  it('generating on a DEMO profile forks and the original plan state never changes', async () => {
    const demo = seedProfile(userA, 'demo_gen', 'DEMO');
    const demoPlan = seedPlan('demo_gen', 'SUGGESTED', [{ kind: 'PAY_OVERDUE', priority: 1 }]);

    const result = await generateFor(demo);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.forked).toBe(true);

    // Original: same plan, still active, untouched content.
    expect(store.plans.get(demoPlan.id)!.status).toBe('SUGGESTED');
    expect(demo.accounts[0]!.currentBalancePaise).toBe(800_000n);

    // Fork: the copied plan was superseded by the new one on the fork —
    // exactly one active plan on the fork, history preserved.
    const forkId = result.value.profileId;
    expect((await store.findActivePlan(forkId))!.id).toBe(result.value.planId);
    const forkPlans = [...store.plans.values()].filter((plan) => plan.profileId === forkId);
    expect(forkPlans).toHaveLength(2);
    expect(forkPlans.filter((plan) => plan.status === 'DISMISSED')).toHaveLength(1);
  });

  it('dismissing a DEMO plan forks and dismisses the copy; the original stays active', async () => {
    seedProfile(userA, 'demo_dismiss', 'DEMO');
    const demoPlan = seedPlan('demo_dismiss', 'SUGGESTED', [{ kind: 'PAY_OVERDUE', priority: 1 }]);

    const result = await dismissPlan(store, userA, demoPlan.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.forked).toBe(true);
    expect(store.plans.get(demoPlan.id)!.status).toBe('SUGGESTED'); // original untouched

    const forkPlan = (await store.findActivePlan(result.value.profileId));
    expect(forkPlan).toBeNull(); // dismissed on the fork
    const forkPlans = [...store.plans.values()].filter((plan) => plan.profileId === result.value.profileId);
    expect(forkPlans.some((plan) => plan.status === 'DISMISSED')).toBe(true);
  });

  it('does not fork when there is nothing to write (inactive DEMO plan)', async () => {
    seedProfile(userA, 'demo_inactive', 'DEMO');
    const demoPlan = seedPlan('demo_inactive', 'COMPLETED', [{ kind: 'PAY_OVERDUE', priority: 1 }]);

    const result = await dismissPlan(store, userA, demoPlan.id);
    expect(result).toEqual({ ok: true, value: { forked: false, profileId: 'demo_inactive', applied: false } });
    // Nothing forked: only the one seeded profile exists for the user.
    expect([...profileStore.profiles.values()].filter((profile) => profile.userId === userA)).toHaveLength(1);
    expect(store.plans.get(demoPlan.id)!.status).toBe('COMPLETED');
  });
});

describe('derivation helpers', () => {
  it('deriveOutstandingObligations: MISSED + due by asOf + unresolved, never later-payment inference', async () => {
    const profile = seedProfile(userA);
    const account = profile.accounts[0]!;
    // A later ON_TIME payment on the same account must NOT resolve the MISSED one.
    account.payments.push({
      id: 'payment_later',
      accountId: account.id,
      dueOn: new Date('2026-12-01'),
      status: 'ON_TIME',
      daysLate: 0,
      amountPaise: null,
      reportedOn: null,
      resolvedAt: null,
    });

    const obligations = deriveOutstandingObligations(profile, asOf);
    expect(obligations).toEqual([{ accountId: 'card_1', dueOn: new Date('2026-11-01').toISOString() }]);

    // Resolved obligations drop out.
    account.payments[0]!.resolvedAt = new Date('2026-12-20');
    expect(deriveOutstandingObligations(profile, asOf)).toEqual([]);
  });

  it('deriveEnquiryBurst: threshold from the engine rules, rate-shopping grouped (same engine input as the dashboard)', () => {
    const profile = seedProfile(userA);
    profile.enquiries = [1, 2, 3].map((n) => ({
      id: `enq_${n}`,
      profileId: profile.id,
      requestedOn: new Date(`2026-12-0${n}`),
      purpose: 'CREDIT_CARD' as const,
      lender: null,
    }));
    expect(deriveEnquiryBurst(profile, asOf.toISOString())).toBe(true);
    expect(deriveEnquiryBurst(profile, asOf.toISOString(), DEFAULT_RULES)).toBe(true);

    const shopping = seedProfile(userA, 'profile_shopping');
    shopping.enquiries = [1, 3, 5, 7, 9].map((day) => ({
      id: `enq_s${day}`,
      profileId: shopping.id,
      requestedOn: new Date(`2026-12-${String(day).padStart(2, '0')}`),
      purpose: 'HOME_LOAN' as const,
      lender: null,
    }));
    expect(deriveEnquiryBurst(shopping, asOf.toISOString())).toBe(false);
  });
});
