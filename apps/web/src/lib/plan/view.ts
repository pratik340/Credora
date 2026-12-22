import type { ActionKind } from '@credora/engine';
import { formatInr } from '../profile/format';
import type { PlanRow } from './types';

/**
 * Pure mapping from a persisted plan to the dashboard card's props. Runs on
 * the server inside the dashboard page — the ONLY place paise becomes a
 * display string, so BigInt money never crosses to the client (blueprint §7):
 * a pay-down travels as a formatted ₹ string, never a BigInt, never a number.
 */

export interface ActionPlanItemView {
  id: string;
  kind: ActionKind;
  priority: number;
  /** Leverage wording — NEVER a promised score delta (copied verbatim from the engine). */
  expectedImpact: string;
  /** The deterministic rule, in plain language (copied verbatim from the engine). */
  rationale: string;
  /** Exact pay-down, formatted with Indian digit grouping (e.g. "₹15,000"), or null. */
  payDown: string | null;
  /** Engine trace rule that produced this item (e.g. ACT-002), for the per-item disclosure. */
  ruleId: string | null;
  status: 'PENDING' | 'DONE' | 'SKIPPED';
}

/**
 * What the plan section renders. The dashboard page maps the latest plan
 * (of any status) into one of these: no plan or a dismissed one shows the
 * generate CTA, an active plan shows its pending steps with controls, a
 * completed plan shows the worked-through summary.
 */
export type ActionPlanSectionProps =
  | { state: 'none' }
  | { state: 'active'; planId: string; items: ActionPlanItemView[] }
  | { state: 'completed'; items: ActionPlanItemView[] };

/** Item kinds the P1 rules produce; anything else has no rule yet (P4 scope). */
const KIND_LABELS: Partial<Record<ActionKind, string>> = {
  PAY_OVERDUE: 'Clear your overdue payments',
  REDUCE_UTILIZATION: 'Bring your utilization down',
  AVOID_NEW_CREDIT: 'Hold off on new credit applications',
};

export function actionItemLabel(kind: ActionKind): string {
  return KIND_LABELS[kind] ?? 'Review your credit profile';
}

function itemsView(plan: PlanRow): ActionPlanItemView[] {
  return plan.items
    .slice()
    .sort((a, b) => a.priority - b.priority)
    .map((item) => ({
      id: item.id,
      kind: item.kind,
      priority: item.priority,
      expectedImpact: item.expectedImpact,
      rationale: item.rationale,
      payDown: item.payDownPaise === null ? null : formatInr(item.payDownPaise),
      ruleId: item.ruleId,
      status: item.status,
    }));
}

export function toPlanSectionProps(
  plan: PlanRow | null,
): ActionPlanSectionProps {
  if (plan === null || plan.status === 'DISMISSED') return { state: 'none' };
  if (plan.status === 'COMPLETED') return { state: 'completed', items: itemsView(plan) };
  return { state: 'active', planId: plan.id, items: itemsView(plan) };
}
