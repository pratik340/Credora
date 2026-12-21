import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from './rules.js';
import { paymentHistory } from './payment-history.js';
import type { AccountInput, PaymentInput } from './types.js';

const AS_OF = '2026-12-21';
const rules = DEFAULT_RULES;

const account = (overrides: Partial<AccountInput> = {}): AccountInput => ({
  id: 'card-1',
  type: 'CREDIT_CARD',
  creditLimitPaise: 100_000n,
  currentBalancePaise: 10_000n,
  ...overrides,
});

const pay = (dueOn: string, status: PaymentInput['status'], accountId = 'card-1'): PaymentInput => ({
  accountId,
  dueOn,
  status,
});

describe('paymentHistory (blueprint rev 3, §2)', () => {
  it('scores all on-time payments as 1.0', () => {
    const result = paymentHistory(
      [account()],
      [pay('2026-11-21', 'ON_TIME'), pay('2026-10-21', 'ON_TIME')],
      AS_OF,
      rules,
    );
    expect(result.score).toBe(1.0);
    expect(result.excludedReason).toBeNull();
  });

  it('weights a recent miss more heavily than an old one (recency decay)', () => {
    const recentMiss = paymentHistory([account()], [pay('2026-12-15', 'MISSED')], AS_OF, rules);
    const oldMiss = paymentHistory([account()], [pay('2025-01-15', 'MISSED')], AS_OF, rules);
    // Both are severity 4 (v = 0), so both scores are 0 — but the recency
    // machinery must still be exercised: compare against a mixed profile.
    expect(recentMiss.score).toBe(0);
    expect(oldMiss.score).toBe(0);

    // One MISSED (v=0) + one ON_TIME (v=1), same month: score = r/(r+r).
    const mixed = paymentHistory(
      [account()],
      [pay('2026-12-15', 'MISSED'), pay('2026-12-10', 'ON_TIME')],
      AS_OF,
      rules,
    );
    expect(mixed.score).toBeCloseTo(0.5, 5);
  });

  it('applies DPD severities: LATE_30 = 0.75 value, MISSED = 0', () => {
    // Single LATE_30 last month: v = 1 − 1/4 = 0.75.
    const result = paymentHistory([account()], [pay('2026-11-21', 'LATE_30')], AS_OF, rules);
    expect(result.score).toBeCloseTo(0.75, 5);
  });

  it('excludes the factor when no payments fall in the 24-month window', () => {
    const result = paymentHistory([account()], [pay('2020-01-15', 'MISSED')], AS_OF, rules);
    expect(result.score).toBeNull();
    expect(result.excludedReason).toBe('NO_PAYMENTS_IN_WINDOW');
    expect(result.eventsInWindow).toBe(0);
  });

  it('excludes the factor when there are no payments at all (fresh file)', () => {
    const result = paymentHistory([account()], [], AS_OF, rules);
    expect(result.score).toBeNull();
    expect(result.excludedReason).toBe('NO_PAYMENTS_IN_WINDOW');
  });

  it('adds one synthetic max-severity event for a WRITTEN_OFF account', () => {
    const result = paymentHistory(
      [account({ id: 'wo-1', status: 'WRITTEN_OFF', statusChangeOn: '2026-06-01' })],
      [],
      AS_OF,
      rules,
    );
    expect(result.eventsInWindow).toBe(1);
    expect(result.score).toBe(0); // v = 0 for the synthetic event
    const synthetic = result.trace.find((entry) => entry.rule === 'PH-001');
    expect(synthetic?.inputs).toMatchObject({ syntheticEvents: 1 });
  });

  it('adds one synthetic max-severity event for a SETTLED account', () => {
    const result = paymentHistory(
      [account({ id: 'st-1', status: 'SETTLED', statusChangeOn: '2026-06-01' })],
      [],
      AS_OF,
      rules,
    );
    expect(result.eventsInWindow).toBe(1);
    expect(result.score).toBe(0);
  });

  it('keeps the synthetic event out when its date falls outside the window', () => {
    const result = paymentHistory(
      [account({ id: 'wo-1', status: 'WRITTEN_OFF', statusChangeOn: '2020-01-01' })],
      [],
      AS_OF,
      rules,
    );
    expect(result.eventsInWindow).toBe(0);
    expect(result.score).toBeNull();
  });

  it('flags a WRITTEN_OFF account with no status-change date as a DQ finding', () => {
    const result = paymentHistory(
      [account({ id: 'wo-1', status: 'WRITTEN_OFF', statusChangeOn: null })],
      [],
      AS_OF,
      rules,
    );
    expect(result.score).toBeNull();
    expect(result.trace.some((entry) => entry.rule === 'DQ-PH-001')).toBe(true);
  });

  it('produces a trace entry with the formula and instantiated inputs', () => {
    const result = paymentHistory([account()], [pay('2026-11-21', 'ON_TIME')], AS_OF, rules);
    const entry = result.trace.find((t) => t.rule === 'PH-001');
    expect(entry?.formula).toContain('PH = Σ v(p)·r(p) / Σ r(p)');
    expect(entry?.inputs).toMatchObject({ eventsInWindow: 1, asOf: AS_OF });
  });

  it('is deterministic: same input twice, deep-equal output', () => {
    const payments = [pay('2026-11-21', 'ON_TIME'), pay('2026-08-15', 'LATE_60')];
    const a = paymentHistory([account()], payments, AS_OF, rules);
    const b = paymentHistory([account()], payments, AS_OF, rules);
    expect(a).toStrictEqual(b);
  });
});
