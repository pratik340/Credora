import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from './rules.js';
import { mixAge, creditKindOf } from './mix-age.js';
import type { AccountInput } from './types.js';

const AS_OF = '2026-12-21';
const rules = DEFAULT_RULES;

const account = (overrides: Partial<AccountInput> = {}): AccountInput => ({
  id: 'card-1',
  type: 'CREDIT_CARD',
  creditLimitPaise: 100_000n,
  currentBalancePaise: 10_000n,
  openedOn: '2021-12-01', // 60 months before AS_OF → full age score
  ...overrides,
});

describe('creditKindOf', () => {
  it('maps card/BNPL to REVOLVING and EMI loans to INSTALLMENT', () => {
    expect(creditKindOf('CREDIT_CARD')).toBe('REVOLVING');
    expect(creditKindOf('BNPL')).toBe('REVOLVING');
    expect(creditKindOf('HOME_LOAN')).toBe('INSTALLMENT');
    expect(creditKindOf('AUTO_LOAN')).toBe('INSTALLMENT');
    expect(creditKindOf('PERSONAL_LOAN')).toBe('INSTALLMENT');
    expect(creditKindOf('CONSUMER_EMI')).toBe('INSTALLMENT');
  });
});

describe('mixAge (blueprint rev 3, §4)', () => {
  it('gives a full score at 60 months of age with 3 kinds present', () => {
    const result = mixAge(
      [
        account(),
        account({ id: 'loan-1', type: 'HOME_LOAN', openedOn: '2024-01-01' }),
        account({ id: 'bnpl-1', type: 'BNPL', openedOn: '2025-01-01' }),
      ],
      AS_OF,
      rules,
    );
    expect(result.ageScore).toBe(1);
    // card + BNPL are both REVOLVING; the home loan is INSTALLMENT → 2 kinds.
    expect(result.mixScore).toBeCloseTo(2 / 3, 5);
    expect(result.score).toBeCloseTo(0.6 + 0.4 * (2 / 3), 5);
  });

  it('caps age at 60 months — older accounts do not score higher', () => {
    const result = mixAge([account({ openedOn: '2000-01-01' })], AS_OF, rules);
    expect(result.ageScore).toBe(1);
  });

  it('scales age linearly below the cap (30 months → 0.5)', () => {
    const result = mixAge([account({ openedOn: '2024-06-21' })], AS_OF, rules);
    expect(result.ageScore).toBeCloseTo(0.5, 5);
    // Only one kind: mix = 1/3. MA = 0.6·0.5 + 0.4·(1/3).
    expect(result.score).toBeCloseTo(0.6 * 0.5 + 0.4 / 3, 5);
  });

  it('counts a CLOSED account toward age — closing old lines hurts', () => {
    const result = mixAge(
      [account({ status: 'CLOSED' }), account({ id: 'new', openedOn: '2026-06-01' })],
      AS_OF,
      rules,
    );
    expect(result.oldestAccountMonths).toBeGreaterThanOrEqual(60);
  });

  it('excludes WRITTEN_OFF/SETTLED accounts from age (penalized in PH instead)', () => {
    const result = mixAge(
      [
        account({ id: 'wo', status: 'WRITTEN_OFF', openedOn: '2000-01-01' }),
        account({ id: 'new', openedOn: '2026-06-01' }),
      ],
      AS_OF,
      rules,
    );
    expect(result.oldestAccountMonths).toBeLessThan(12);
  });

  it('flags undated accounts as a DQ finding and excludes them from age', () => {
    const result = mixAge(
      [account({ openedOn: null }), account({ id: 'dated', openedOn: '2024-06-21' })],
      AS_OF,
      rules,
    );
    expect(result.trace.some((entry) => entry.rule === 'DQ-MA-001')).toBe(true);
    expect(result.ageScore).toBeCloseTo(0.5, 5);
  });

  it('excludes the factor when no account has an openedOn date', () => {
    const result = mixAge([account({ openedOn: null })], AS_OF, rules);
    expect(result.score).toBeNull();
    expect(result.excludedReason).toBe('NO_DATED_ACCOUNTS');
  });

  it('is deterministic: same input twice, deep-equal output', () => {
    const accounts = [account(), account({ id: 'l', type: 'AUTO_LOAN', openedOn: '2023-01-01' })];
    expect(mixAge(accounts, AS_OF, rules)).toStrictEqual(mixAge(accounts, AS_OF, rules));
  });
});
