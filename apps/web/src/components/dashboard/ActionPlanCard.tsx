'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { TraceEntry } from '@credora/engine';
import { TracePanel } from './TracePanel';
import styles from './dashboard.module.css';
import { actionItemLabel, type ActionPlanItemView, type ActionPlanSectionProps } from '@/lib/plan/view';
import type { ProfileActionResult } from '@/lib/profile/action-result';
import type { ItemResolution } from '@/lib/plan/types';
import { dismissPlanAction, generatePlanAction, transitionItemAction } from '@/actions/plan';

/**
 * The dashboard's action-plan card. Presentational over ActionPlanSectionProps
 * (the server page maps the persisted plan through toPlanSectionProps) with
 * the three controls wired to the plan server actions: generate, per-item
 * DONE/SKIPPED, and plan dismissal. Every item opens the rule that produced
 * it via its persisted ruleId — the same explainability contract as the rest
 * of the dashboard.
 */

const STATUS_LABELS = { PENDING: 'to do', DONE: 'done', SKIPPED: 'skipped' } as const;

/** Everything the card needs to drive one plan operation. */
export interface PlanRunner {
  outcome: ProfileActionResult | null;
  pendingStep: string | null;
  run: (step: string, action: () => Promise<ProfileActionResult>) => Promise<void>;
}

/**
 * Runs one plan operation: tracks the pending step for the disabled/
 * loading states and records the outcome. The pending marker is cleared
 * in a finally block, so an unexpectedly rejecting action can never leave
 * the controls stuck disabled; the rejection itself still propagates
 * (existing behavior — the outcome region only reports resolved results).
 */
export function usePlanActionRunner(onSettled: () => void): PlanRunner {
  const [outcome, setOutcome] = useState<ProfileActionResult | null>(null);
  const [pendingStep, setPendingStep] = useState<string | null>(null);

  async function run(step: string, action: () => Promise<ProfileActionResult>): Promise<void> {
    setPendingStep(step);
    try {
      setOutcome(await action());
    } finally {
      setPendingStep(null);
    }
    onSettled();
  }

  return { outcome, pendingStep, run };
}

function PlanOutcome({ outcome }: { outcome: ProfileActionResult | null }) {
  if (outcome === null) return null;
  return outcome.ok ? (
    <p role="status" className={styles.muted}>
      {outcome.message}
    </p>
  ) : (
    <p role="alert" className={styles.muted}>
      {outcome.error}
    </p>
  );
}

export function ActionPlanCard({ view }: { view: ActionPlanSectionProps }) {
  const router = useRouter();
  const { outcome, pendingStep, run } = usePlanActionRunner(() => router.refresh());

  if (view.state === 'none') {
    return (
      <section className={styles.card} aria-labelledby="plan-heading">
        <h2 id="plan-heading">Your action plan</h2>
        <p>
          Credora can turn your profile into a short list of steps — the highest-leverage first —
          each with the rule behind it and what it can realistically change.
        </p>
        <button
          type="button"
          className={styles.cta}
          disabled={pendingStep !== null}
          onClick={() => run('generate', generatePlanAction)}
        >
          {pendingStep === 'generate' ? 'Preparing…' : 'Create my action plan'}
        </button>
        <PlanOutcome outcome={outcome} />
      </section>
    );
  }

  if (view.state === 'completed') {
    return (
      <section className={styles.card} aria-labelledby="plan-heading">
        <h2 id="plan-heading">Your action plan — all steps handled</h2>
        <ul className={styles.planList}>
          {view.items.map((item) => (
            <li key={item.id} className={styles.planItem}>
              <PlanItemBody item={item} />
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={styles.cta}
          disabled={pendingStep !== null}
          onClick={() => run('generate', generatePlanAction)}
        >
          {pendingStep === 'generate' ? 'Preparing…' : 'Generate a fresh plan'}
        </button>
        <PlanOutcome outcome={outcome} />
      </section>
    );
  }

  const pendingItems = view.items.filter((item) => item.status === 'PENDING');

  async function resolve(itemId: string, resolution: ItemResolution): Promise<void> {
    await run(`item:${itemId}`, () => transitionItemAction({ itemId, resolution }));
  }

  return (
    <section className={styles.card} aria-labelledby="plan-heading">
      <h2 id="plan-heading">Your action plan</h2>
      <p className={styles.muted}>
        Steps come from Credora&apos;s own rules, highest-leverage first. Acting on them changes
        your next analysis through your profile data — Credora never promises a score change.
      </p>
      <ul className={styles.planList}>
        {view.items.map((item) => (
          <li key={item.id} className={styles.planItem}>
            <PlanItemBody item={item} />
            {item.status === 'PENDING' ? (
              <div className={styles.planActions}>
                <button
                  type="button"
                  className={styles.cta}
                  disabled={pendingStep !== null}
                  onClick={() => resolve(item.id, 'DONE')}
                >
                  {pendingStep === `item:${item.id}` ? 'Saving…' : 'Mark done'}
                </button>
                <button
                  type="button"
                  className={styles.ctaSecondary}
                  disabled={pendingStep !== null}
                  onClick={() => resolve(item.id, 'SKIPPED')}
                >
                  Skip
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <button
        type="button"
        className={styles.ctaSecondary}
        disabled={pendingStep !== null}
        onClick={() => run('dismiss', () => dismissPlanAction({ planId: view.planId }))}
      >
        {pendingStep === 'dismiss' ? 'Dismissing…' : 'Dismiss this plan'}
      </button>
      <PlanOutcome outcome={outcome} />
      {pendingItems.length === 0 ? (
        <p role="status" className={styles.muted}>
          Every step on this plan is handled. Generate a fresh plan to see what your updated
          profile suggests.
        </p>
      ) : null}
    </section>
  );
}

/** One plan step: title, leverage wording, pay-down amount, and the rule disclosure. */
function PlanItemBody({ item }: { item: ActionPlanItemView }) {
  const trace: TraceEntry[] = item.ruleId
    ? [{ rule: item.ruleId, message: item.rationale }]
    : [{ rule: 'PLAN-ITEM', message: item.rationale }];
  return (
    <>
      <div>
        <strong>
          {item.priority}. {actionItemLabel(item.kind)}
        </strong>
        <span className={styles.excludedChip}>{STATUS_LABELS[item.status]}</span>
      </div>
      <p className={styles.muted}>{item.expectedImpact}</p>
      {item.payDown !== null ? <p>Pay down about {item.payDown} to reach the low-utilization band.</p> : null}
      <TracePanel entries={trace} label="The rule behind this step" />
    </>
  );
}
