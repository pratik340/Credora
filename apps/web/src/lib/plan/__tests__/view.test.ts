import { describe, expect, it } from 'vitest';
import { toPlanSectionProps, actionItemLabel } from '../view';
import type { PlanRow } from '../types';

/**
 * The plan → dashboard-card mapping: priority ordering, verbatim engine
 * wording, and the money contract — a pay-down crosses the boundary as a
 * formatted ₹ string (BigInt is formatted away at this edge, never serialized).
 */

function planRow(overrides: Partial<PlanRow> = {}): PlanRow {
  return {
    id: 'plan_1',
    profileId: 'profile_1',
    status: 'SUGGESTED',
    engineVersion: 'test',
    generatedAt: new Date('2026-12-21T09:00:00Z'),
    createdAt: new Date('2026-12-21T09:00:00Z'),
    items: [],
    ...overrides,
  };
}

describe('toPlanSectionProps', () => {
  it('maps null and DISMISSED plans to the none state', () => {
    expect(toPlanSectionProps(null)).toEqual({ state: 'none' });
    expect(toPlanSectionProps(planRow({ status: 'DISMISSED' }))).toEqual({ state: 'none' });
  });

  it('maps a completed plan to the completed state with its items', () => {
    const plan = planRow({ status: 'COMPLETED' });
    const view = toPlanSectionProps(plan);
    expect(view.state).toBe('completed');
  });

  it('sorts items by ascending priority and formats the pay-down as an INR string', () => {
    const plan = planRow({
      items: [
        {
          id: 'item_2',
          planId: 'plan_1',
          kind: 'REDUCE_UTILIZATION',
          priority: 2,
          expectedImpact: 'high leverage',
          rationale: 'utilization is high',
          status: 'PENDING',
          doneAt: null,
          resolvedAt: null,
          payDownPaise: 15_000_000n, // ₹1,50,000
          ruleId: 'ACT-002',
        },
        {
          id: 'item_1',
          planId: 'plan_1',
          kind: 'PAY_OVERDUE',
          priority: 1,
          expectedImpact: 'highest leverage',
          rationale: 'overdue exists',
          status: 'PENDING',
          doneAt: null,
          resolvedAt: null,
          payDownPaise: null,
          ruleId: 'ACT-001',
        },
      ],
    });
    const view = toPlanSectionProps(plan);
    if (view.state !== 'active') throw new Error('expected an active plan');
    expect(view.items.map((item) => item.id)).toEqual(['item_1', 'item_2']); // priority order
    const reduce = view.items[1]!;
    // Money contract: the pay-down is a display string, never a BigInt/number.
    expect(typeof reduce.payDown).toBe('string');
    expect(reduce.payDown).toBe('₹1,50,000.00'); // Intl en-IN formats both decimal places
    expect(view.items[0]!.payDown).toBeNull();
  });
});

describe('actionItemLabel', () => {
  it('labels the three P1 rule kinds and falls back neutrally for P4 kinds', () => {
    expect(actionItemLabel('PAY_OVERDUE')).toMatch(/overdue/i);
    expect(actionItemLabel('REDUCE_UTILIZATION')).toMatch(/utilization/i);
    expect(actionItemLabel('AVOID_NEW_CREDIT')).toMatch(/new credit/i);
    // Never invented by a P1 rule — the fallback must not advise anything.
    expect(actionItemLabel('PAY_EMI_ON_TIME')).toMatch(/review/i);
  });
});
