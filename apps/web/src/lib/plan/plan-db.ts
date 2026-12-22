import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import type { ActionKind } from '@credora/engine';
import type { ProfileSource } from '../profile/types';
import { forkProfileTreeTx } from '../profile/profile-db';
import type { ItemResolution, NewPlanItem, PlanRow, PlanStatus } from './types';

/**
 * Persistence boundary for the P3a plan flows.
 *
 * The service layer depends on this interface only; tests run against an
 * in-memory implementation (mirroring the profile store's pattern), and the
 * Prisma implementation maps generated rows onto the plain types in
 * ./types.ts so nothing downstream imports @prisma/client.
 *
 * The two concurrency guarantees, both proven by test:
 * - Exactly ONE active plan per profile, even under racing regeneration —
 *   createPlanSuperseding serializes on a `SELECT … FOR UPDATE` of the
 *   profile row, then dismisses prior SUGGESTED/IN_PROGRESS plans and creates
 *   the new one in the same transaction. Prisma has no partial unique index,
 *   so the row lock is the enforcement point.
 * - Item transitions apply exactly once — the guarded updateMany
 *   ({ id, status: PENDING, plan active }) makes DONE/SKIPPED terminal and
 *   idempotent under races; a `SELECT … FOR UPDATE` of the plan row keeps the
 *   plan-status transitions (SUGGESTED → IN_PROGRESS → COMPLETED) from
 *   reading stale PENDING counts.
 */

export type ItemTransitionOutcome =
  | {
      ok: true;
      itemId: string;
      planId: string;
      status: ItemResolution;
      planStatus: PlanStatus;
      resolvedAt: Date;
      /** MISSED payments whose resolvedAt was set (only when resolving PAY_OVERDUE obligations). */
      resolvedPayments: number;
    }
  | { ok: false; code: 'ITEM_NOT_FOUND' | 'ITEM_NOT_PENDING' | 'PLAN_NOT_ACTIVE' };

export interface PlanStore {
  /** The profile's active plan (SUGGESTED or IN_PROGRESS) with its items. */
  findActivePlan(profileId: string): Promise<PlanRow | null>;
  /** The profile's most recent plan of ANY status — the dashboard's plan card reads it. */
  findLatestPlan(profileId: string): Promise<PlanRow | null>;
  /** Ownership + state context of one plan, for re-deriving authorization. */
  findPlanContext(
    planId: string,
  ): Promise<{ profileId: string; userId: string; profileSource: ProfileSource; planStatus: PlanStatus } | null>;
  /** Ownership + state context of one item, for re-deriving authorization. */
  findItemContext(itemId: string): Promise<
    {
      itemId: string;
      kind: ActionKind;
      planId: string;
      planStatus: PlanStatus;
      profileId: string;
      userId: string;
      profileSource: ProfileSource;
    } | null
  >;
  /**
   * Atomic superseding create (locked decision 2): dismiss the profile's
   * prior SUGGESTED/IN_PROGRESS plans and create the new plan with its items
   * in ONE transaction. An empty item list creates nothing (a plan with no
   * items is a healthy profile, not an empty record) — but still supersedes:
   * prior active plans are dismissed and planId comes back null. Plan history
   * is preserved; the dismissed plans' rows are never touched beyond status.
   */
  createPlanSuperseding(
    profileId: string,
    /** The exact asOf the generation service used to derive the items — persisted as generatedAt. */
    generatedAt: Date,
    engineVersion: string,
    items: NewPlanItem[],
  ): Promise<{ planId: string | null }>;
  /**
   * Guarded item transition on a USER_ENTERED profile: resolves the item
   * atomically with the plan-status transitions and — when the item is a
   * PAY_OVERDUE marked DONE — with setting resolvedAt on the underlying
   * outstanding MISSED payments (locked decision 5).
   */
  transitionItem(
    itemId: string,
    resolution: ItemResolution,
    resolvedAt: Date,
    resolveOverduePayments: boolean,
  ): Promise<ItemTransitionOutcome>;
  /** Explicit dismissal; only a SUGGESTED/IN_PROGRESS plan can be dismissed. */
  dismissPlan(planId: string): Promise<{ applied: boolean }>;
  /**
   * DEMO-firewall paths (locked decision 4): fork the profile tree — the fork
   * carries the active plan with its DONE/SKIPPED progress, copied by
   * forkProfileTreeTx — and apply the plan write to the FORK'S COPY in the
   * SAME transaction. The DEMO original's content (plan state included) is
   * never mutated; the plan is never regenerated as a substitute for copying.
   */
  forkAndCreatePlan(
    profileId: string,
    /** The exact asOf the generation service used — persisted as the fork's new plan's generatedAt. */
    generatedAt: Date,
    engineVersion: string,
    items: NewPlanItem[],
  ): Promise<{ forkId: string; planId: string | null }>;
  forkAndTransitionItem(
    profileId: string,
    itemId: string,
    resolution: ItemResolution,
    resolvedAt: Date,
    resolveOverduePayments: boolean,
  ): Promise<{ forkId: string; outcome: ItemTransitionOutcome }>;
  forkAndDismissPlan(profileId: string): Promise<{ forkId: string }>;
}

const ACTIVE_PLAN_STATUSES: PlanStatus[] = ['SUGGESTED', 'IN_PROGRESS'];

const planInclude = {
  items: { orderBy: { priority: 'asc' as const } },
} satisfies Prisma.ActionPlanInclude;

type PrismaPlanWithItems = Prisma.ActionPlanGetPayload<{ include: typeof planInclude }>;

function toPlanRow(plan: PrismaPlanWithItems): PlanRow {
  return {
    id: plan.id,
    profileId: plan.profileId,
    status: plan.status as PlanStatus,
    engineVersion: plan.engineVersion,
    generatedAt: plan.generatedAt,
    createdAt: plan.createdAt,
    items: plan.items.map((item) => ({
      id: item.id,
      planId: item.planId,
      kind: item.kind,
      priority: item.priority,
      expectedImpact: item.expectedImpact,
      rationale: item.rationale,
      status: item.status,
      doneAt: item.doneAt,
      resolvedAt: item.resolvedAt,
      payDownPaise: item.payDownPaise,
      ruleId: item.ruleId,
    })),
  };
}

function itemsToPrisma(items: NewPlanItem[]) {
  return items.map((item) => ({
    kind: item.kind,
    priority: item.priority,
    expectedImpact: item.expectedImpact,
    rationale: item.rationale,
    status: 'PENDING' as const,
    resolvedAt: null,
    payDownPaise: item.payDownPaise,
    ruleId: item.ruleId,
  }));
}

/**
 * Superseding create inside the caller's transaction. `FOR UPDATE` on the
 * profile row serializes racing regenerations: the second transaction blocks
 * until the first commits, then dismisses the first's plan — so exactly one
 * active plan survives regardless of interleaving.
 */
export async function createPlanSupersedingInTx(
  tx: Prisma.TransactionClient,
  profileId: string,
  generatedAt: Date,
  engineVersion: string,
  items: NewPlanItem[],
): Promise<{ planId: string | null }> {
  await tx.$queryRaw`SELECT id FROM "CreditProfile" WHERE id = ${profileId} FOR UPDATE`;

  // Supersession: prior active plans are flipped to DISMISSED, preserving
  // history (locked decision 2). No SUPERSEDED enum value exists; DISMISSED
  // is the decided terminal state for a replaced plan.
  await tx.actionPlan.updateMany({
    where: { profileId, status: { in: ACTIVE_PLAN_STATUSES } },
    data: { status: 'DISMISSED' },
  });

  if (items.length === 0) return { planId: null };

  const created = await tx.actionPlan.create({
    data: {
      profileId,
      engineVersion,
      status: 'SUGGESTED',
      generatedAt,
      items: { create: itemsToPrisma(items) },
    },
    include: planInclude,
  });
  return { planId: created.id };
}

/**
 * Guarded item transition inside the caller's transaction. The updateMany
 * guard makes the resolution terminal and race-safe; the FOR UPDATE on the
 * plan row keeps concurrent transitions on DIFFERENT items of the same plan
 * from reading stale PENDING counts while flipping plan status.
 */
export async function transitionItemInTx(
  tx: Prisma.TransactionClient,
  itemId: string,
  resolution: ItemResolution,
  resolvedAt: Date,
  resolveOverduePayments: boolean,
): Promise<ItemTransitionOutcome> {
  const item = await tx.actionItem.findUnique({
    where: { id: itemId },
    select: {
      kind: true,
      planId: true,
      plan: { select: { id: true, profileId: true, generatedAt: true, status: true } },
    },
  });
  if (!item) return { ok: false, code: 'ITEM_NOT_FOUND' };

  await tx.$queryRaw`SELECT id FROM "ActionPlan" WHERE id = ${item.planId} FOR UPDATE`;

  const applied = await tx.actionItem.updateMany({
    where: {
      id: itemId,
      status: 'PENDING',
      plan: { status: { in: ACTIVE_PLAN_STATUSES } },
    },
    data: { status: resolution, resolvedAt },
  });
  if (applied.count === 0) {
    // Lost the race or the item/plan was not eligible — re-read to say which.
    const fresh = await tx.actionItem.findUnique({
      where: { id: itemId },
      select: { status: true, plan: { select: { status: true } } },
    });
    if (!fresh) return { ok: false, code: 'ITEM_NOT_FOUND' };
    return fresh.plan.status === 'SUGGESTED' || fresh.plan.status === 'IN_PROGRESS'
      ? { ok: false, code: 'ITEM_NOT_PENDING' }
      : { ok: false, code: 'PLAN_NOT_ACTIVE' };
  }

  // Completion → next analysis (locked decision 5): marking a PAY_OVERDUE
  // item DONE sets resolvedAt explicitly on the outstanding MISSED payments
  // the plan was generated from — due on or before the plan's persisted
  // generatedAt (the exact asOf the generation service derived it with, NOT
  // the row's createdAt, which can be later), still unresolved. Historical
  // payment STATUS is never rewritten, and obligations that fell due AFTER
  // generation are left for the next plan to flag. SKIPPED never resolves
  // anything — the user declined the action, the debt remains.
  let resolvedPayments = 0;
  if (resolveOverduePayments) {
    const result = await tx.payment.updateMany({
      where: {
        account: { profileId: item.plan.profileId },
        status: 'MISSED',
        resolvedAt: null,
        dueOn: { lte: item.plan.generatedAt },
      },
      data: { resolvedAt },
    });
    resolvedPayments = result.count;
  }

  // Plan lifecycle (locked decision 3): the first resolution moves
  // SUGGESTED → IN_PROGRESS; when no PENDING item remains the plan is
  // COMPLETED. Both checks run under the plan-row lock.
  const pendingCount = await tx.actionItem.count({
    where: { planId: item.planId, status: 'PENDING' },
  });
  const planStatus: PlanStatus =
    pendingCount === 0 ? 'COMPLETED' : item.plan.status === 'SUGGESTED' ? 'IN_PROGRESS' : (item.plan.status as PlanStatus);
  await tx.actionPlan.update({ where: { id: item.planId }, data: { status: planStatus } });

  return { ok: true, itemId, planId: item.planId, status: resolution, planStatus, resolvedAt, resolvedPayments };
}

export class PrismaPlanStore implements PlanStore {
  constructor(private readonly prisma: PrismaClient) {}

  async findActivePlan(profileId: string): Promise<PlanRow | null> {
    const plan = await this.prisma.actionPlan.findFirst({
      where: { profileId, status: { in: ACTIVE_PLAN_STATUSES } },
      include: planInclude,
      orderBy: { createdAt: 'desc' },
    });
    return plan ? toPlanRow(plan) : null;
  }

  async findLatestPlan(profileId: string): Promise<PlanRow | null> {
    const plan = await this.prisma.actionPlan.findFirst({
      where: { profileId },
      include: planInclude,
      orderBy: { createdAt: 'desc' },
    });
    return plan ? toPlanRow(plan) : null;
  }

  async findPlanContext(planId: string) {
    const plan = await this.prisma.actionPlan.findUnique({
      where: { id: planId },
      select: {
        id: true,
        status: true,
        profileId: true,
        profile: { select: { userId: true, source: true } },
      },
    });
    if (!plan) return null;
    return {
      profileId: plan.profileId,
      userId: plan.profile.userId,
      profileSource: plan.profile.source as ProfileSource,
      planStatus: plan.status as PlanStatus,
    };
  }

  async findItemContext(itemId: string) {
    const item = await this.prisma.actionItem.findUnique({
      where: { id: itemId },
      select: {
        id: true,
        kind: true,
        planId: true,
        plan: {
          select: { id: true, status: true, profileId: true, profile: { select: { userId: true, source: true } } },
        },
      },
    });
    if (!item) return null;
    return {
      itemId: item.id,
      kind: item.kind,
      planId: item.planId,
      planStatus: item.plan.status as PlanStatus,
      profileId: item.plan.profileId,
      userId: item.plan.profile.userId,
      profileSource: item.plan.profile.source as ProfileSource,
    };
  }

  async createPlanSuperseding(
    profileId: string,
    generatedAt: Date,
    engineVersion: string,
    items: NewPlanItem[],
  ): Promise<{ planId: string | null }> {
    return this.prisma.$transaction((tx) => createPlanSupersedingInTx(tx, profileId, generatedAt, engineVersion, items));
  }

  async transitionItem(
    itemId: string,
    resolution: ItemResolution,
    resolvedAt: Date,
    resolveOverduePayments: boolean,
  ): Promise<ItemTransitionOutcome> {
    return this.prisma.$transaction((tx) =>
      transitionItemInTx(tx, itemId, resolution, resolvedAt, resolveOverduePayments),
    );
  }

  async dismissPlan(planId: string): Promise<{ applied: boolean }> {
    const applied = await this.prisma.actionPlan.updateMany({
      where: { id: planId, status: { in: ACTIVE_PLAN_STATUSES } },
      data: { status: 'DISMISSED' },
    });
    return { applied: applied.count > 0 };
  }

  async forkAndCreatePlan(
    profileId: string,
    generatedAt: Date,
    engineVersion: string,
    items: NewPlanItem[],
  ): Promise<{ forkId: string; planId: string | null }> {
    return this.prisma.$transaction(async (tx) => {
      const { forkId } = await forkProfileTreeTx(tx, profileId, null, null);
      const created = await createPlanSupersedingInTx(tx, forkId, generatedAt, engineVersion, items);
      return { forkId, planId: created.planId };
    });
  }

  async forkAndTransitionItem(
    profileId: string,
    itemId: string,
    resolution: ItemResolution,
    resolvedAt: Date,
    resolveOverduePayments: boolean,
  ): Promise<{ forkId: string; outcome: ItemTransitionOutcome }> {
    return this.prisma.$transaction(async (tx) => {
      // The fork carries the original's ACTIVE plan; the item must be on it.
      // Engine plans never emit two items of one kind, so kind identifies the
      // copied item inside the copied plan.
      const source = await tx.actionItem.findUnique({
        where: { id: itemId },
        select: { kind: true, plan: { select: { status: true } } },
      });
      if (!source) return { forkId: '', outcome: { ok: false, code: 'ITEM_NOT_FOUND' } as const };
      if (source.plan.status !== 'SUGGESTED' && source.plan.status !== 'IN_PROGRESS') {
        return { forkId: '', outcome: { ok: false, code: 'PLAN_NOT_ACTIVE' } as const };
      }

      const { forkId, copiedActivePlanId } = await forkProfileTreeTx(tx, profileId, null, null);
      if (!copiedActivePlanId) {
        return { forkId, outcome: { ok: false, code: 'PLAN_NOT_ACTIVE' } as const };
      }
      const copiedItem = await tx.actionItem.findFirst({
        where: { planId: copiedActivePlanId, kind: source.kind },
        select: { id: true },
      });
      if (!copiedItem) return { forkId, outcome: { ok: false, code: 'ITEM_NOT_FOUND' } as const };

      const outcome = await transitionItemInTx(tx, copiedItem.id, resolution, resolvedAt, resolveOverduePayments);
      return { forkId, outcome };
    });
  }

  async forkAndDismissPlan(profileId: string): Promise<{ forkId: string }> {
    return this.prisma.$transaction(async (tx) => {
      const { forkId } = await forkProfileTreeTx(tx, profileId, null, null);
      await tx.actionPlan.updateMany({
        where: { profileId: forkId, status: { in: ACTIVE_PLAN_STATUSES } },
        data: { status: 'DISMISSED' },
      });
      return { forkId };
    });
  }
}
