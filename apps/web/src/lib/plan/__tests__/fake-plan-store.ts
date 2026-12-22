import type { InMemoryProfileStore } from '../../profile/__tests__/fake-store';
import type { ProfileBasics } from '../../profile/types';
import type { ItemResolution, NewPlanItem, PlanRow } from '../types';
import type { ItemTransitionOutcome, PlanStore } from '../plan-db';

/**
 * In-memory PlanStore mirroring the PrismaPlanStore's semantics:
 *
 * - createPlanSuperseding dismisses prior SUGGESTED/IN_PROGRESS plans and
 *   creates the new plan as one observable step — exactly one active plan.
 * - Item transitions are guarded (PENDING + active plan only), so DONE and
 *   SKIPPED are terminal.
 * - The forkAnd* paths fork the profile tree via the profile fake (basics
 *   carried unchanged) and apply the plan write to the fork's COPIED plan,
 *   never to the original — mirroring forkProfileTreeTx's same-transaction
 *   plan copy. A PAY_OVERDUE DONE resolves the outstanding MISSED payments
 *   on the fork's copies only.
 *
 * Write operations run on a promise queue, mirroring the real store's
 * FOR UPDATE serialization (single-threaded JS cannot interleave them); the
 * genuine concurrent-transaction guarantee is proven against real PostgreSQL
 * in plan-db.integration.test.ts.
 */
export class InMemoryPlanStore implements PlanStore {
  plans = new Map<string, PlanRow>();
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly profiles: InMemoryProfileStore) {}

  private id(): string {
    return `plan_row_${this.nextId++}`;
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private isActive(status: PlanRow['status']): boolean {
    return status === 'SUGGESTED' || status === 'IN_PROGRESS';
  }

  async findActivePlan(profileId: string): Promise<PlanRow | null> {
    return (
      [...this.plans.values()]
        .filter((plan) => plan.profileId === profileId && this.isActive(plan.status))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
    );
  }

  async findLatestPlan(profileId: string): Promise<PlanRow | null> {
    return (
      [...this.plans.values()]
        .filter((plan) => plan.profileId === profileId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
    );
  }

  async findPlanContext(planId: string) {
    const plan = this.plans.get(planId);
    if (!plan) return null;
    const profile = await this.profiles.findProfile(plan.profileId);
    if (!profile) return null;
    return {
      profileId: plan.profileId,
      userId: profile.userId,
      profileSource: profile.source,
      planStatus: plan.status,
    };
  }

  async findItemContext(itemId: string) {
    for (const plan of this.plans.values()) {
      const item = plan.items.find((candidate) => candidate.id === itemId);
      if (!item) continue;
      const profile = await this.profiles.findProfile(plan.profileId);
      if (!profile) return null;
      return {
        itemId: item.id,
        kind: item.kind,
        planId: plan.id,
        planStatus: plan.status,
        profileId: plan.profileId,
        userId: profile.userId,
        profileSource: profile.source,
      };
    }
    return null;
  }

  async createPlanSuperseding(
    profileId: string,
    generatedAt: Date,
    engineVersion: string,
    items: NewPlanItem[],
  ): Promise<{ planId: string | null }> {
    return this.serialized(async () => {
      this.dismissActivePlans(profileId);
      if (items.length === 0) return { planId: null };
      return { planId: this.createPlan(profileId, generatedAt, engineVersion, items, 'SUGGESTED').id };
    });
  }

  async transitionItem(
    itemId: string,
    resolution: ItemResolution,
    resolvedAt: Date,
    resolveOverduePayments: boolean,
  ): Promise<ItemTransitionOutcome> {
    return this.serialized(async () => {
      const plan = [...this.plans.values()].find((candidate) =>
        candidate.items.some((item) => item.id === itemId),
      );
      if (!plan) return { ok: false, code: 'ITEM_NOT_FOUND' } as const;
      return this.applyTransition(plan, itemId, resolution, resolvedAt, resolveOverduePayments);
    });
  }

  async dismissPlan(planId: string): Promise<{ applied: boolean }> {
    return this.serialized(async () => {
      const plan = this.plans.get(planId);
      if (!plan) return { applied: false };
      if (!this.isActive(plan.status)) return { applied: false };
      plan.status = 'DISMISSED';
      return { applied: true };
    });
  }

  async forkAndCreatePlan(
    profileId: string,
    generatedAt: Date,
    engineVersion: string,
    items: NewPlanItem[],
  ): Promise<{ forkId: string; planId: string | null }> {
    return this.serialized(async () => {
      const forkId = await this.forkTree(profileId);
      // The fork carries the original's active plan (copied below); the new
      // plan supersedes that copy on the fork — never on the original.
      this.copyActivePlan(profileId, forkId);
      this.dismissActivePlans(forkId);
      if (items.length === 0) return { forkId, planId: null };
      return { forkId, planId: this.createPlan(forkId, generatedAt, engineVersion, items, 'SUGGESTED').id };
    });
  }

  async forkAndTransitionItem(
    profileId: string,
    itemId: string,
    resolution: ItemResolution,
    resolvedAt: Date,
    resolveOverduePayments: boolean,
  ): Promise<{ forkId: string; outcome: ItemTransitionOutcome }> {
    return this.serialized(async () => {
      const sourcePlan = [...this.plans.values()].find((candidate) =>
        candidate.items.some((item) => item.id === itemId),
      );
      const sourceItem = sourcePlan?.items.find((item) => item.id === itemId);
      if (!sourcePlan || !sourceItem) {
        return { forkId: '', outcome: { ok: false, code: 'ITEM_NOT_FOUND' } as const };
      }
      if (!this.isActive(sourcePlan.status)) {
        return { forkId: '', outcome: { ok: false, code: 'PLAN_NOT_ACTIVE' } as const };
      }

      const forkId = await this.forkTree(profileId);
      const copiedPlan = this.copyActivePlan(profileId, forkId);
      if (!copiedPlan) return { forkId, outcome: { ok: false, code: 'PLAN_NOT_ACTIVE' } as const };
      // Engine plans never emit two items of one kind, so kind identifies the
      // copied item inside the copied plan.
      const copiedItem = copiedPlan.items.find((item) => item.kind === sourceItem.kind);
      if (!copiedItem) return { forkId, outcome: { ok: false, code: 'ITEM_NOT_FOUND' } as const };

      return {
        forkId,
        outcome: this.applyTransition(copiedPlan, copiedItem.id, resolution, resolvedAt, resolveOverduePayments),
      };
    });
  }

  async forkAndDismissPlan(profileId: string): Promise<{ forkId: string }> {
    return this.serialized(async () => {
      const forkId = await this.forkTree(profileId);
      this.copyActivePlan(profileId, forkId);
      this.dismissActivePlans(forkId);
      return { forkId };
    });
  }

  /** Mirrors the guarded updateMany + plan-status transitions of transitionItemInTx. */
  private applyTransition(
    plan: PlanRow,
    itemId: string,
    resolution: ItemResolution,
    resolvedAt: Date,
    resolveOverduePayments: boolean,
  ): ItemTransitionOutcome {
    const item = plan.items.find((candidate) => candidate.id === itemId);
    if (!item) return { ok: false, code: 'ITEM_NOT_FOUND' };
    if (item.status !== 'PENDING') return { ok: false, code: 'ITEM_NOT_PENDING' };
    if (!this.isActive(plan.status)) return { ok: false, code: 'PLAN_NOT_ACTIVE' };

    item.status = resolution;
    item.resolvedAt = resolvedAt;

    let resolvedPayments = 0;
    if (resolveOverduePayments) {
      const profile = this.profiles.profiles.get(plan.profileId);
      for (const account of profile?.accounts ?? []) {
        for (const payment of account.payments) {
          if (payment.status === 'MISSED' && payment.resolvedAt === null && payment.dueOn.getTime() <= plan.generatedAt.getTime()) {
            payment.resolvedAt = resolvedAt;
            resolvedPayments += 1;
          }
        }
      }
    }

    const pending = plan.items.filter((candidate) => candidate.status === 'PENDING').length;
    plan.status = pending === 0 ? 'COMPLETED' : plan.status === 'SUGGESTED' ? 'IN_PROGRESS' : plan.status;

    return { ok: true, itemId, planId: plan.id, status: resolution, planStatus: plan.status, resolvedAt, resolvedPayments };
  }

  private dismissActivePlans(profileId: string): void {
    for (const plan of this.plans.values()) {
      if (plan.profileId === profileId && this.isActive(plan.status)) plan.status = 'DISMISSED';
    }
  }

  private createPlan(
    profileId: string,
    generatedAt: Date,
    engineVersion: string,
    items: NewPlanItem[],
    status: PlanRow['status'],
  ): PlanRow {
    const planId = this.id();
    const plan: PlanRow = {
      id: planId,
      profileId,
      status,
      engineVersion,
      generatedAt,
      createdAt: new Date(),
      items: items.map((item) => ({
        id: this.id(),
        planId,
        kind: item.kind,
        priority: item.priority,
        expectedImpact: item.expectedImpact,
        rationale: item.rationale,
        status: 'PENDING',
        doneAt: null,
        resolvedAt: null,
        payDownPaise: item.payDownPaise,
        ruleId: item.ruleId,
      })),
    };
    this.plans.set(planId, plan);
    return plan;
  }

  /**
   * Mirrors forkProfileTreeTx's plan copy: the original's ACTIVE plan — with
   * its DONE/SKIPPED progress — is copied onto the fork (fork, never
   * regenerate); plan history stays with the original.
   */
  private copyActivePlan(sourceProfileId: string, forkId: string): PlanRow | null {
    const active = [...this.plans.values()]
      .filter((plan) => plan.profileId === sourceProfileId && this.isActive(plan.status))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (!active) return null;
    const planId = this.id();
    const copied: PlanRow = {
      ...structuredClone(active),
      id: planId,
      profileId: forkId,
      // Mirrors forkProfileTreeTx: the copy's generatedAt is preserved (it
      // anchors resolution); its createdAt is the fork moment.
      generatedAt: active.generatedAt,
      createdAt: new Date(),
      items: active.items.map((item) => ({ ...structuredClone(item), id: this.id(), planId })),
    };
    this.plans.set(planId, copied);
    return copied;
  }

  /** Forks the profile tree with its own basics carried unchanged (entry-path fork semantics). */
  private async forkTree(profileId: string): Promise<string> {
    const profile = await this.profiles.findProfile(profileId);
    if (!profile) throw new Error('Profile to fork not found');
    const basics: ProfileBasics = {
      score: profile.score,
      isThinFile: profile.isThinFile,
      monthlyIncomePaise: profile.monthlyIncomePaise,
    };
    return this.profiles.forkProfileTree(profileId, basics);
  }
}
