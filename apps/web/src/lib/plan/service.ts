import {
  actionPlan,
  DEFAULT_RULES,
  ENGINE_VERSION,
  enquiries,
  type ActionItem as EngineActionItem,
  type EngineRules,
  type OverdueObligationInput,
} from '@credora/engine';
import { toEngineInput } from '../profile/engine-input';
import type { ProfileRow } from '../profile/types';
import type { ItemResolution, ItemStatus, NewPlanItem, PlanStatus } from './types';
import type { ItemTransitionOutcome, PlanStore } from './plan-db';

/**
 * Plan service — the business rules for P3a plan generation and lifecycle.
 *
 * Every function re-derives authorization from the authenticated userId
 * (never from a client-supplied ID alone); a plan or item belongs to the
 * caller or the operation fails without mutating anything. On a DEMO profile
 * every write forks first (locked decision 4): the fork carries the profile
 * tree AND the active plan with its progress, and the write lands on the
 * fork's copy in the same transaction.
 *
 * The engine is called UNCHANGED — no formula edits, ENGINE_VERSION pins the
 * rule set on every persisted plan.
 */

export type PlanServiceErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ITEM_NOT_PENDING'
  | 'PLAN_NOT_ACTIVE';

export type PlanServiceResult<T> = { ok: true; value: T } | { ok: false; code: PlanServiceErrorCode };

export interface GeneratePlanResult {
  /** Null when the profile is healthy (zero items): no empty plan rows are persisted. */
  planId: string | null;
  profileId: string;
  forked: boolean;
  itemCount: number;
}

export interface TransitionPlanResult {
  forked: boolean;
  profileId: string;
  planId: string;
  itemId: string;
  status: ItemStatus;
  /** The plan's status after the transition (IN_PROGRESS or COMPLETED). */
  planStatus: PlanStatus;
  /** Exactly the `now` the caller passed — resolution timestamps are caller-supplied. */
  resolvedAt: Date;
  /** MISSED payments whose resolvedAt was set (only on a PAY_OVERDUE marked DONE). */
  resolvedPaymentCount: number;
}

export interface DismissPlanResult {
  forked: boolean;
  profileId: string;
  /** False when the plan was already resolved or dismissed (idempotent no-op). */
  applied: boolean;
}

/**
 * The outstanding-obligation derivation (locked decision 1): a MISSED payment
 * whose due date has passed (dueOn ≤ asOf) and whose resolvedAt is still null.
 *
 * A later payment on the same account NEVER implies an earlier missed
 * installment was resolved — historical payment status is preserved exactly as
 * entered. Resolution is explicit: resolvedAt is set by the plan service when
 * a PAY_OVERDUE item is marked DONE (see transitionItem). Deterministic order
 * (accountId, then dueOn) so the engine's trace is stable.
 */
export function deriveOutstandingObligations(profile: ProfileRow, asOf: Date): OverdueObligationInput[] {
  const obligations = profile.accounts.flatMap((account) =>
    account.payments
      .filter((payment) => payment.status === 'MISSED' && payment.resolvedAt === null && payment.dueOn.getTime() <= asOf.getTime())
      .map((payment) => ({ accountId: payment.accountId, dueOn: payment.dueOn.toISOString() })),
  );
  obligations.sort(
    (a, b) => a.accountId.localeCompare(b.accountId) || a.dueOn.localeCompare(b.dueOn),
  );
  return obligations;
}

/**
 * Enquiry-burst derivation from the SAME engine input the dashboard builds
 * (toEngineInput) — grouped count ≥ threshold, rate-shopping grouping
 * included, via the engine's own enquiries() function.
 */
export function deriveEnquiryBurst(profile: ProfileRow, asOfIso: string, rules: EngineRules = DEFAULT_RULES): boolean {
  const input = toEngineInput(profile, asOfIso);
  return enquiries(input.enquiries, asOfIso, rules).groupedCountInWindow >= rules.enquiryBurstThreshold;
}

/**
 * Persisted item → engine trace rule. The P1 rules emit exactly these three
 * kinds; anything else has no producing rule yet (P4 scope) and persists a
 * null ruleId. A service test asserts each mapping matches a rule actually
 * present in the plan's trace.
 */
function traceRuleOf(kind: EngineActionItem['kind']): string | null {
  switch (kind) {
    case 'PAY_OVERDUE':
      return 'ACT-001';
    case 'REDUCE_UTILIZATION':
      return 'ACT-002';
    case 'AVOID_NEW_CREDIT':
      return 'ACT-003';
    default:
      // PAY_EMI_ON_TIME / DIVERSIFY_CREDIT_MIX / CHECK_REPORT_ERRORS are not
      // produced by any P1 rule — never invented here.
      return null;
  }
}

/**
 * Generate and persist the user's action plan (locked decisions 1, 2, 4).
 *
 * The plan is derived from the SAME engine input the dashboard builds, then
 * persisted atomically: prior SUGGESTED/IN_PROGRESS plans are dismissed in
 * the same transaction that creates the new one (exactly one active plan,
 * even under racing generations). Items persist the engine's wording
 * verbatim — rationale and expectedImpact are never rewritten — plus the
 * exact payDownPaise and the trace-rule link.
 *
 * Generation proceeds on new-to-credit / thin-file profiles: the action rules
 * are history-agnostic and their guidance (clear overdue, pay down balances)
 * applies to a new file too; the NTC path governs the Profile Strength
 * composite, which generation never reads.
 *
 * Completion → next-analysis contract (locked decision 5), enforced by
 * transitionItem below — generation is affected ONLY through:
 *  - PAY_OVERDUE + DONE ⇒ the underlying outstanding MISSED payments get
 *    resolvedAt set explicitly, so the next generation's
 *    deriveOutstandingObligations no longer counts them and PAY_OVERDUE
 *    stops firing; and
 *  - REDUCE_UTILIZATION + DONE ⇒ NO automatic data change: the next
 *    analysis reflects completion solely through the balances the user
 *    actually edits via the P2 entry flows. The service never writes
 *    balances or payments — that would fabricate data.
 */
export async function generatePlan(
  store: PlanStore,
  userId: string,
  profile: ProfileRow,
  asOf: Date,
): Promise<PlanServiceResult<GeneratePlanResult>> {
  if (profile.userId !== userId) return { ok: false, code: 'FORBIDDEN' };

  const asOfIso = asOf.toISOString();
  const engineInput = toEngineInput(profile, asOfIso);
  const obligations = deriveOutstandingObligations(profile, asOf);
  const burst = deriveEnquiryBurst(profile, asOfIso);
  const plan = actionPlan(engineInput.accounts, obligations, burst, asOfIso, DEFAULT_RULES);

  const items: NewPlanItem[] = plan.items.map((item) => ({
    kind: item.kind,
    priority: item.priority,
    expectedImpact: item.expectedImpact,
    rationale: item.rationale,
    payDownPaise: item.payDownPaise ?? null,
    ruleId: traceRuleOf(item.kind),
  }));

  if (profile.source === 'DEMO') {
    // Demo firewall: the fork carries the original's active plan (copied,
    // never regenerated); the new plan then supersedes that copy on the fork
    // in the SAME transaction. The DEMO original is untouched.
    const { forkId, planId } = await store.forkAndCreatePlan(profile.id, asOf, ENGINE_VERSION, items);
    return { ok: true, value: { planId, profileId: forkId, forked: true, itemCount: items.length } };
  }

  const { planId } = await store.createPlanSuperseding(profile.id, asOf, ENGINE_VERSION, items);
  return { ok: true, value: { planId, profileId: profile.id, forked: false, itemCount: items.length } };
}

/**
 * Resolve a pending item — DONE or SKIPPED, both terminal (locked decision 3).
 *
 * First resolution moves the plan SUGGESTED → IN_PROGRESS; when no PENDING
 * item remains the plan is COMPLETED. resolvedAt is exactly the caller's
 * `now` (the caller owns the clock; the service never reads one).
 *
 * The completion → next-analysis contract (locked decision 5), documented on
 * generatePlan: marking a PAY_OVERDUE item DONE sets resolvedAt on the
 * underlying outstanding MISSED payments — due on or before the plan's
 * persisted generatedAt (the exact asOf generatePlan derived it with), still
 * unresolved — in the SAME transaction, so the next generation stops
 * flagging them. SKIPPED resolves nothing. Any other kind
 * changes no data; REDUCE_UTILIZATION completion reaches the next analysis
 * only through balances the user actually edits.
 */
export async function transitionItem(
  store: PlanStore,
  userId: string,
  itemId: string,
  resolution: ItemResolution,
  now: Date,
): Promise<PlanServiceResult<TransitionPlanResult>> {
  const context = await store.findItemContext(itemId);
  if (!context) return { ok: false, code: 'NOT_FOUND' };
  if (context.userId !== userId) return { ok: false, code: 'FORBIDDEN' };

  const resolveOverdue = context.kind === 'PAY_OVERDUE' && resolution === 'DONE';

  if (context.profileSource === 'DEMO') {
    // Demo firewall: fork (carrying the active plan + progress), then resolve
    // the FORK'S COPY of the item — one atomic transaction. An inactive-plan
    // item fails without forking: the fork would have nothing to resolve.
    if (context.planStatus !== 'SUGGESTED' && context.planStatus !== 'IN_PROGRESS') {
      return { ok: false, code: 'PLAN_NOT_ACTIVE' };
    }
    const { forkId, outcome } = await store.forkAndTransitionItem(
      context.profileId,
      itemId,
      resolution,
      now,
      resolveOverdue,
    );
    return transitionResult(forkId, true, outcome, resolution);
  }

  const outcome = await store.transitionItem(itemId, resolution, now, resolveOverdue);
  return transitionResult(context.profileId, false, outcome, resolution);
}

function transitionResult(
  profileId: string,
  forked: boolean,
  outcome: ItemTransitionOutcome,
  resolution: ItemResolution,
): PlanServiceResult<TransitionPlanResult> {
  if (!outcome.ok) {
    return { ok: false, code: outcome.code === 'ITEM_NOT_FOUND' ? 'NOT_FOUND' : outcome.code };
  }
  return {
    ok: true,
    value: {
      forked,
      profileId,
      planId: outcome.planId,
      itemId: outcome.itemId,
      status: resolution,
      planStatus: outcome.planStatus,
      resolvedAt: outcome.resolvedAt,
      resolvedPaymentCount: outcome.resolvedPayments,
    },
  };
}

/**
 * Explicitly dismiss an active plan (locked decision 3). Idempotent: an
 * already-resolved or dismissed plan is reported as applied: false and, on a
 * DEMO profile, forks nothing. History is preserved — the plan row is only
 * re-statused, its items untouched.
 */
export async function dismissPlan(
  store: PlanStore,
  userId: string,
  planId: string,
): Promise<PlanServiceResult<DismissPlanResult>> {
  const context = await store.findPlanContext(planId);
  if (!context) return { ok: false, code: 'NOT_FOUND' };
  if (context.userId !== userId) return { ok: false, code: 'FORBIDDEN' };

  const active = context.planStatus === 'SUGGESTED' || context.planStatus === 'IN_PROGRESS';
  if (!active) {
    return { ok: true, value: { forked: false, profileId: context.profileId, applied: false } };
  }

  if (context.profileSource === 'DEMO') {
    // Demo firewall: fork (the copy carries the active plan), dismiss the
    // copy on the fork — the original's plan state never changes.
    const { forkId } = await store.forkAndDismissPlan(context.profileId);
    return { ok: true, value: { forked: true, profileId: forkId, applied: true } };
  }

  const { applied } = await store.dismissPlan(planId);
  return { ok: true, value: { forked: false, profileId: context.profileId, applied } };
}
