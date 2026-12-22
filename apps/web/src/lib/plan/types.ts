import type { ActionKind } from '@credora/engine';

/**
 * Plain TypeScript row types for the P3a plan domain. They mirror the Prisma
 * ActionPlan/ActionItem models but carry no Prisma imports, so the service
 * layer stays testable without a database client. Money is BigInt paise —
 * never a float, never a JSON number (base-10 strings at JSON boundaries only).
 */

export type PlanStatus = 'SUGGESTED' | 'IN_PROGRESS' | 'COMPLETED' | 'DISMISSED';

export type ItemStatus = 'PENDING' | 'DONE' | 'SKIPPED';

/** A user's resolution of a pending item. DONE and SKIPPED are both terminal. */
export type ItemResolution = 'DONE' | 'SKIPPED';

export interface PlanItemRow {
  id: string;
  planId: string;
  kind: ActionKind;
  /** Engine-computed ordering; 1 = do first. */
  priority: number;
  /** Leverage wording — NEVER a promised score delta (copied verbatim from the engine). */
  expectedImpact: string;
  /** The deterministic rule, in plain language (copied verbatim from the engine). */
  rationale: string;
  status: ItemStatus;
  /** Superseded by resolvedAt; no longer written. Kept until the P3a review decides removal. */
  doneAt: Date | null;
  /** Single resolution timestamp for DONE and SKIPPED alike. */
  resolvedAt: Date | null;
  /** Exact paise pay-down when kind = REDUCE_UTILIZATION. */
  payDownPaise: bigint | null;
  /** Engine trace rule that produced this item (e.g. ACT-002). */
  ruleId: string | null;
}

export interface PlanRow {
  id: string;
  profileId: string;
  status: PlanStatus;
  /** Pins which engine rule set generated the plan. */
  engineVersion: string;
  /** The exact asOf instant the generation service used — anchors the PAY_OVERDUE resolution cutoff. */
  generatedAt: Date;
  /** When the record was persisted; can be later than generatedAt. Never used as a derivation cutoff. */
  createdAt: Date;
  /** Ordered by priority ascending. */
  items: PlanItemRow[];
}

/** A plan item to persist, mapped verbatim from the engine's ActionItem output. */
export interface NewPlanItem {
  kind: ActionKind;
  priority: number;
  expectedImpact: string;
  rationale: string;
  payDownPaise: bigint | null;
  ruleId: string | null;
}
