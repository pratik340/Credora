import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from './rules.js';
import { actionPlan } from './actions.js';
import { enquiries } from './enquiries.js';
import type { AccountInput, EnquiryInput, OverdueObligationInput } from './types.js';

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
  it('fires PAY_OVERDUE at priority 1 on an explicitly declared overdue obligation', () => {
    const obligations: OverdueObligationInput[] = [{ accountId: 'card-1', dueOn: '2026-11-21' }];
    const result = actionPlan([card()], obligations, false, AS_OF, rules);
    expect(result.items[0]?.kind).toBe('PAY_OVERDUE');
    expect(result.items[0]?.priority).toBe(1);
  });

  it('does not fire PAY_OVERDUE for historical late/missed payments with no declared obligation', () => {
    // Review regression: the plan API takes NO payment history at all —
    // late/missed events belong to payment-history scoring exclusively, and
    // only a declared OverdueObligationInput can fire PAY_OVERDUE. With no
    // declared obligation nothing fires, and current status is never
    // inferred from the absence of a later event.
    const result = actionPlan([card()], [], false, AS_OF, rules);
    expect(result.items.some((entry) => entry.kind === 'PAY_OVERDUE')).toBe(false);
    expect(result.trace.some((entry) => entry.rule === 'ACT-001')).toBe(false);
  });

  it('fires PAY_OVERDUE only on explicitly declared obligations and keeps them out of PH scoring', () => {
    // Two accounts with identical history-like patterns: one with a declared
    // outstanding obligation, one without. Only the declared one fires.
    const accounts = [card(), card({ id: 'card-2' })];
    const obligations: OverdueObligationInput[] = [{ accountId: 'card-1', dueOn: '2026-11-01' }];
    const result = actionPlan(accounts, obligations, false, AS_OF, rules);
    expect(result.items[0]?.kind).toBe('PAY_OVERDUE');
    expect(result.trace.find((entry) => entry.rule === 'ACT-001')?.inputs).toMatchObject({
      currentlyOverdueAccountIds: 'card-1',
    });
  });

  it('fires PAY_OVERDUE per declared obligation regardless of input order', () => {
    const obligations: OverdueObligationInput[] = [
      { accountId: 'card-2', dueOn: '2026-11-01' },
      { accountId: 'card-1', dueOn: '2026-10-01' },
    ];
    const accounts = [card(), card({ id: 'card-2' })];
    const a = actionPlan(accounts, obligations, false, AS_OF, rules);
    const b = actionPlan(accounts, [...obligations].reverse(), false, AS_OF, rules);
    expect(a.items[0]?.kind).toBe('PAY_OVERDUE');
    expect(a).toStrictEqual(b); // order-independent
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

  it('excludes a negative-balance account from the pay-down consistently with utilization', () => {
    // Review regression: one invalid (negative) record must not skew
    // REDUCE_UTILIZATION. Aggregate over valid accounts only: 30,000/100,000
    // = 30% → inside the LOW band edge, so no item fires at all; the
    // negative account affects neither numerator, denominator, nor pay-down.
    const accounts = [
      card({ id: 'neg', currentBalancePaise: -50_000n, creditLimitPaise: 100_000n }),
      card({ currentBalancePaise: 30_000n }),
    ];
    const result = actionPlan(accounts, [], false, AS_OF, rules);
    expect(result.items.find((entry) => entry.kind === 'REDUCE_UTILIZATION')).toBeUndefined();
  });

  it('pays down to the 30% band using only validated balances when the negative account would have changed the result', () => {
    // Valid line alone: 60,000/100,000 → pay down 30,000. The negative
    // record, had it been included, would have shifted both totals.
    const accounts = [
      card({ id: 'neg', currentBalancePaise: -50_000n, creditLimitPaise: 100_000n }),
      card({ currentBalancePaise: 60_000n }),
    ];
    const result = actionPlan(accounts, [], false, AS_OF, rules);
    const item = result.items.find((entry) => entry.kind === 'REDUCE_UTILIZATION');
    expect(item?.payDownPaise).toBe(30_000n);
  });

  it('fires AVOID_NEW_CREDIT on an enquiry burst and never advises closing accounts', () => {
    const result = actionPlan([card()], [], true, AS_OF, rules);
    const item = result.items.find((entry) => entry.kind === 'AVOID_NEW_CREDIT');
    expect(item).toBeDefined();
    expect(item?.rationale).toContain('Space out new applications');
    expect(item?.rationale).toContain('Do not close existing accounts');
  });

  it('orders items: PAY_OVERDUE, then REDUCE_UTILIZATION, then AVOID_NEW_CREDIT', () => {
    const obligations: OverdueObligationInput[] = [{ accountId: 'card-1', dueOn: '2026-11-21' }];
    const result = actionPlan([card({ currentBalancePaise: 90_000n })], obligations, true, AS_OF, rules);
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
    const obligations: OverdueObligationInput[] = [{ accountId: 'card-1', dueOn: '2026-11-21' }];
    const result = actionPlan([card({ currentBalancePaise: 95_000n })], obligations, true, AS_OF, rules);
    for (const item of result.items) {
      expect(item.expectedImpact.toLowerCase()).not.toContain('score');
      expect(item.expectedImpact.toLowerCase()).not.toContain('guarantee');
      expect(item.rationale.toLowerCase()).not.toContain('guarantee');
    }
  });

  it('is deterministic: same input twice, deep-equal output', () => {
    const obligations: OverdueObligationInput[] = [{ accountId: 'card-1', dueOn: '2026-11-21' }];
    const a = actionPlan([card({ currentBalancePaise: 60_000n })], obligations, true, AS_OF, rules);
    const b = actionPlan([card({ currentBalancePaise: 60_000n })], obligations, true, AS_OF, rules);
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
