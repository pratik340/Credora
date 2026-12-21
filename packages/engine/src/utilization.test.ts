import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from './rules.js';
import { utilization } from './utilization.js';
import type { AccountInput } from './types.js';

const account = (overrides: Partial<AccountInput> = {}): AccountInput => ({
  id: 'card-1',
  type: 'CREDIT_CARD',
  creditLimitPaise: 100_000n,
  currentBalancePaise: 30_000n,
  ...overrides,
});

describe('utilization (blueprint rev 3)', () => {
  it('calculates aggregate and per-account ratios using revolving lines only', () => {
    const result = utilization(
      [
        account(),
        account({ id: 'bnpl-1', type: 'BNPL', creditLimitPaise: 50_000n, currentBalancePaise: 25_000n }),
        account({ id: 'loan-1', type: 'PERSONAL_LOAN', creditLimitPaise: null, currentBalancePaise: 900_000n }),
      ],
      DEFAULT_RULES,
    );
    // Only the card and BNPL participate: (30000 + 25000) / (100000 + 50000).
    expect(result.aggregateRatio).toBeCloseTo(55_000 / 150_000, 5);
    expect(result.perAccount).toHaveLength(2);
    expect(result.band).toBe('MODERATE');
  });

  it('excludes null and zero limits and flags them as data quality findings', () => {
    const result = utilization(
      [
        account({ id: 'null-limit', creditLimitPaise: null, currentBalancePaise: 90_000n }),
        account({ id: 'zero-limit', creditLimitPaise: 0n, currentBalancePaise: 80_000n }),
        account({ id: 'valid', creditLimitPaise: 100_000n, currentBalancePaise: 20_000n }),
      ],
      DEFAULT_RULES,
    );
    expect(result.aggregateRatio).toBe(0.2);
    expect(result.dqFindings.map((finding) => finding.rule)).toEqual([
      'DQ-UTIL-001',
      'DQ-UTIL-001',
    ]);
  });

  it('excludes missing balances and returns NONE when no usable account remains', () => {
    const result = utilization([account({ currentBalancePaise: null })], DEFAULT_RULES);
    expect(result.aggregateRatio).toBeNull();
    expect(result.band).toBe('NONE');
    expect(result.dqFindings[0]?.rule).toBe('DQ-UTIL-002');
  });

  it('allows over-limit balances and classifies them as MAXED', () => {
    const result = utilization([account({ currentBalancePaise: 125_000n })], DEFAULT_RULES);
    expect(result.aggregateRatio).toBe(1.25);
    expect(result.band).toBe('MAXED');
  });

  it('returns a trace with the rule and instantiated inputs', () => {
    const result = utilization([account()], DEFAULT_RULES);
    expect(result.trace[0]).toMatchObject({ rule: 'UTIL-001', output: 0.3 });
    expect(result.trace[0]?.inputs).toMatchObject({ totalBalancePaise: '30000', totalLimitPaise: '100000' });
  });

  it('classifies band edges exactly (0.3 / 0.5 / 0.9 ratios)', () => {
    // 30_000/100_000 = 0.30 → LOW (inclusive edge)
    expect(utilization([account()], DEFAULT_RULES).band).toBe('LOW');
    // 50_000/100_000 = 0.50 → MODERATE
    expect(utilization([account({ currentBalancePaise: 50_000n })], DEFAULT_RULES).band).toBe('MODERATE');
    // 90_000/100_000 = 0.90 → HIGH
    expect(utilization([account({ currentBalancePaise: 90_000n })], DEFAULT_RULES).band).toBe('HIGH');
    // 90_001/100_000 → MAXED
    expect(utilization([account({ currentBalancePaise: 90_001n })], DEFAULT_RULES).band).toBe('MAXED');
  });

  it('stays exact for very large balances near and beyond 2^53 paise', () => {
    // 2^53 paise balance on a 2^54 paise limit — ratio exactly 0.5. A float
    // division of the two operands would round both first; safeRatio must not.
    const balance = 2n ** 53n;
    const limit = 2n ** 54n;
    const result = utilization([account({ creditLimitPaise: limit, currentBalancePaise: balance })], DEFAULT_RULES);
    expect(result.aggregateRatio).toBe(0.5);
  });

  it('flags a negative balance as a data-quality finding instead of a ratio', () => {
    const result = utilization([account({ currentBalancePaise: -5_000n })], DEFAULT_RULES);
    expect(result.aggregateRatio).toBeNull();
    expect(result.band).toBe('NONE');
    expect(result.dqFindings.some((finding) => finding.rule === 'DQ-UTIL-003')).toBe(true);
  });

  it('excludes a negative-balance account from the aggregate AND per-account consistently', () => {
    // Review regression: with one negative and one positive balance, the
    // negative record must not reduce the aggregate while perAccount drops
    // it. Only the valid 30_000/100_000 line participates in both.
    const result = utilization(
      [
        account({ id: 'neg', currentBalancePaise: -50_000n }),
        account(),
      ],
      DEFAULT_RULES,
    );
    expect(result.aggregateRatio).toBe(0.3); // 30_000 / 100_000, unaffected by the negative record
    expect(result.perAccount).toHaveLength(1);
    expect(result.perAccount[0]?.accountId).toBe('card-1');
    expect(result.dqFindings.some((finding) => finding.rule === 'DQ-UTIL-003')).toBe(true);
    expect(result.band).toBe('LOW');
  });
});
