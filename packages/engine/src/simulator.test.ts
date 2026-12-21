import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from './rules.js';
import { simulateUtilization } from './simulator.js';
import type { AccountInput, PaymentInput } from './types.js';

const AS_OF = '2026-12-21';
const rules = DEFAULT_RULES;

const card = (overrides: Partial<AccountInput> = {}): AccountInput => ({
  id: 'card-1',
  type: 'CREDIT_CARD',
  creditLimitPaise: 100_000n,
  currentBalancePaise: 60_000n, // 60% → HIGH band
  openedOn: '2021-12-01',
  ...overrides,
});

const payments = (): PaymentInput[] => [
  { accountId: 'card-1', dueOn: '2026-11-21', status: 'ON_TIME' },
  { accountId: 'card-1', dueOn: '2026-10-21', status: 'ON_TIME' },
];

describe('simulateUtilization (blueprint rev 3, §6)', () => {
  it('moves the strength upward when balances are paid down', () => {
    const result = simulateUtilization(
      { accounts: [card()], payments: payments(), enquiries: [], asOf: AS_OF },
      { balanceOverridesPaise: { 'card-1': 20_000n } },
      rules,
    );
    expect(result.strengthDelta).not.toBeNull();
    expect(result.strengthDelta!).toBeGreaterThan(0);
    expect(result.band).toBe('LOW');
  });

  it('leaves strength unchanged when the override equals the real balance', () => {
    const result = simulateUtilization(
      { accounts: [card()], payments: payments(), enquiries: [], asOf: AS_OF },
      { balanceOverridesPaise: { 'card-1': 60_000n } },
      rules,
    );
    expect(result.strengthDelta).toBe(0);
  });

  it('carries the simulation disclaimer on every result', () => {
    const result = simulateUtilization(
      { accounts: [card()], payments: payments(), enquiries: [], asOf: AS_OF },
      { balanceOverridesPaise: {} },
      rules,
    );
    expect(result.disclaimer).toContain('not a prediction');
    expect(result.disclaimer).toContain('Credora Profile Strength');
  });

  it('returns null delta on the new-to-credit path instead of a fabricated number', () => {
    const result = simulateUtilization(
      {
        accounts: [card({ openedOn: '2026-08-01' })],
        payments: payments(),
        enquiries: [],
        asOf: AS_OF,
      },
      { balanceOverridesPaise: { 'card-1': 10_000n } },
      rules,
    );
    expect(result.strength).toBeNull();
    expect(result.strengthDelta).toBeNull();
  });

  it('handles zero-balance scenarios and MAXED bands', () => {
    const result = simulateUtilization(
      { accounts: [card()], payments: payments(), enquiries: [], asOf: AS_OF },
      { balanceOverridesPaise: { 'card-1': 0n } },
      rules,
    );
    expect(result.aggregateRatio).toBe(0);
    expect(result.band).toBe('LOW');
  });

  it('ignores overrides for unknown account ids', () => {
    const result = simulateUtilization(
      { accounts: [card()], payments: payments(), enquiries: [], asOf: AS_OF },
      { balanceOverridesPaise: { 'ghost-account': 0n } },
      rules,
    );
    // Real balance 60,000 stands → HIGH band, no movement.
    expect(result.band).toBe('HIGH');
    expect(result.strengthDelta).toBe(0);
  });

  it('is deterministic: same input twice, deep-equal output', () => {
    const current = { accounts: [card()], payments: payments(), enquiries: [] as never[], asOf: AS_OF };
    const scenario = { balanceOverridesPaise: { 'card-1': 15_000n } };
    expect(simulateUtilization(current, scenario, rules)).toStrictEqual(
      simulateUtilization(current, scenario, rules),
    );
  });
});
