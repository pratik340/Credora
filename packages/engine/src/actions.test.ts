import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from './rules.js';
import { actionPlan } from './actions.js';
import { enquiries } from './enquiries.js';
import type { AccountInput, EnquiryInput, PaymentInput } from './types.js';

const AS_OF = '2026-12-21';
const rules = DEFAULT_RULES;

const card = (overrides: Partial<AccountInput> = {}): AccountInput => ({
  id: 'card-1',
  type: 'CREDIT_CARD',
  creditLimitPaise: 100_000n,
  currentBalancePaise: 10_000n,
  openedOn: '2021-12-01',
  ...overrides,
});

describe('actionPlan (blueprint rev 3, §6)', () => {
  it('puts PAY_OVERDUE first when any payment is overdue', () => {
    const payments: PaymentInput[] = [{ accountId: 'card-1', dueOn: '2026-11-21', status: 'LATE_30' }];
    const result = actionPlan([card()], payments, false, AS_OF, rules);
    expect(result.items[0]?.kind).toBe('PAY_OVERDUE');
    expect(result.items[0]?.priority).toBe(1);
  });

  it('generates REDUCE_UTILIZATION with the exact pay-down to reach 30%', () => {
    // Balance 60,000 on limit 100,000 → target 30,000 → pay down 30,000.
    const result = actionPlan([card({ currentBalancePaise: 60_000n })], [], false, AS_OF, rules);
    const item = result.items.find((entry) => entry.kind === 'REDUCE_UTILIZATION');
    expect(item).toBeDefined();
    expect(item?.payDownPaise).toBe(30_000n);
    expect(item?.rationale).toContain('do not close cards');
  });

  it('does not fire REDUCE_UTILIZATION when utilization is within the LOW band', () => {
    const result = actionPlan([card({ currentBalancePaise: 20_000n })], [], false, AS_OF, rules);
    expect(result.items.find((entry) => entry.kind === 'REDUCE_UTILIZATION')).toBeUndefined();
  });

  it('computes the pay-down in pure BigInt paise (no float rounding)', () => {
    // Limit 99,999, balance 33,333. Target balance = ceil(0.3 × 99,999) =
    // ceil(29,999.7) = 30,000. Pay-down = 33,333 − 30,000 = 3,333 paise.
    const result = actionPlan(
      [card({ creditLimitPaise: 99_999n, currentBalancePaise: 33_333n })],
      [],
      false,
      AS_OF,
      rules,
    );
    const item = result.items.find((entry) => entry.kind === 'REDUCE_UTILIZATION');
    expect(item?.payDownPaise).toBe(3_333n);
  });

  it('fires AVOID_NEW_CREDIT on an enquiry burst and never advises closing accounts', () => {
    const result = actionPlan([card()], [], true, AS_OF, rules);
    const item = result.items.find((entry) => entry.kind === 'AVOID_NEW_CREDIT');
    expect(item).toBeDefined();
    expect(item?.rationale).toContain('Space out new applications');
    expect(item?.rationale).toContain('Do not close existing accounts');
  });

  it('orders items: PAY_OVERDUE, then REDUCE_UTILIZATION, then AVOID_NEW_CREDIT', () => {
    const payments: PaymentInput[] = [{ accountId: 'card-1', dueOn: '2026-11-21', status: 'MISSED' }];
    const result = actionPlan([card({ currentBalancePaise: 90_000n })], payments, true, AS_OF, rules);
    expect(result.items.map((entry) => entry.kind)).toEqual([
      'PAY_OVERDUE',
      'REDUCE_UTILIZATION',
      'AVOID_NEW_CREDIT',
    ]);
    expect(result.items.map((entry) => entry.priority)).toEqual([1, 2, 3]);
  });

  it('produces no items and an ACT-000 trace for a healthy profile', () => {
    const result = actionPlan([card({ currentBalancePaise: 10_000n })], [], false, AS_OF, rules);
    expect(result.items).toHaveLength(0);
    expect(result.trace.some((entry) => entry.rule === 'ACT-000')).toBe(true);
  });

  it('never emits wording that promises a score delta', () => {
    const payments: PaymentInput[] = [{ accountId: 'card-1', dueOn: '2026-11-21', status: 'LATE_60' }];
    const result = actionPlan([card({ currentBalancePaise: 95_000n })], payments, true, AS_OF, rules);
    for (const item of result.items) {
      expect(item.expectedImpact.toLowerCase()).not.toContain('score');
      expect(item.expectedImpact.toLowerCase()).not.toContain('guarantee');
      expect(item.rationale.toLowerCase()).not.toContain('guarantee');
    }
  });

  it('is deterministic: same input twice, deep-equal output', () => {
    const payments: PaymentInput[] = [{ accountId: 'card-1', dueOn: '2026-11-21', status: 'LATE_30' }];
    const a = actionPlan([card({ currentBalancePaise: 60_000n })], payments, true, AS_OF, rules);
    const b = actionPlan([card({ currentBalancePaise: 60_000n })], payments, true, AS_OF, rules);
    expect(a).toStrictEqual(b);
  });

  it('agrees with the enquiries module on what counts as a burst', () => {
    const pulls: EnquiryInput[] = [
      { id: 'c1', requestedOn: '2026-12-01', purpose: 'CREDIT_CARD' },
      { id: 'c2', requestedOn: '2026-11-01', purpose: 'CREDIT_CARD' },
      { id: 'c3', requestedOn: '2026-10-01', purpose: 'CREDIT_CARD' },
    ];
    const eq = enquiries(pulls, AS_OF, rules);
    const burst = eq.groupedCountInWindow >= rules.enquiryBurstThreshold;
    const result = actionPlan([card()], [], burst, AS_OF, rules);
    expect(result.items.some((entry) => entry.kind === 'AVOID_NEW_CREDIT')).toBe(true);
  });
});
