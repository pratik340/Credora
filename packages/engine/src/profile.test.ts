import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, ENGINE_VERSION } from './rules.js';
import { analyzeProfile } from './profile.js';
import type { AccountInput, EnquiryInput, PaymentInput } from './types.js';

const AS_OF = '2026-12-21';
const rules = DEFAULT_RULES;

const account = (overrides: Partial<AccountInput> = {}): AccountInput => ({
  id: 'card-1',
  type: 'CREDIT_CARD',
  creditLimitPaise: 100_000n,
  currentBalancePaise: 10_000n,
  openedOn: '2021-12-01', // 60+ months → not new-to-credit
  ...overrides,
});

const onTime = (dueOn: string, accountId = 'card-1'): PaymentInput => ({
  accountId,
  dueOn,
  status: 'ON_TIME',
});

const enq = (id: string, requestedOn: string, purpose: EnquiryInput['purpose'] = 'CREDIT_CARD'): EnquiryInput => ({
  id,
  requestedOn,
  purpose,
});

const perfectInput = {
  accounts: [account()],
  payments: [
    onTime('2026-11-21'),
    onTime('2026-10-21'),
    onTime('2026-09-21'),
    onTime('2026-08-21'),
  ],
  enquiries: [],
  asOf: AS_OF,
};

describe('analyzeProfile (blueprint rev 3, §5)', () => {
  it('produces a full composite for a clean profile with all four factors', () => {
    const result = analyzeProfile(perfectInput, rules);
    expect(result.available).toBe(true);
    expect(result.strength).not.toBeNull();
    expect(result.strength).toBeGreaterThanOrEqual(0);
    expect(result.strength).toBeLessThanOrEqual(100);
    expect(result.band).toBe('EXCELLENT');
    expect(result.factors).toHaveLength(4);
    expect(result.factors.every((factor) => factor.score !== null)).toBe(true);
  });

  it('renormalizes weights proportionally when a factor is excluded', () => {
    // No payments at all → PH excluded; UTIL/MA/EQ renormalize over 0.65.
    const result = analyzeProfile({ ...perfectInput, payments: [] }, rules);
    const ph = result.factors.find((factor) => factor.key === 'PAYMENT_HISTORY');
    expect(ph?.excluded).toBeTruthy();
    const activeWeight = result.factors
      .filter((factor) => factor.score !== null)
      .reduce((sum, factor) => sum + factor.weight, 0);
    expect(activeWeight).toBeCloseTo(0.65, 5);
    // PH weight 0.35 renormalized: each remaining factor's effective weight
    // is weight/0.65 — verify via the trace.
    const ps = result.trace.find((entry) => entry.rule === 'PS-001');
    expect(ps?.inputs).toMatchObject({ activeWeight: expect.closeTo(0.65, 3) });
  });

  it('renormalizes with two excluded factors', () => {
    // No payments and no revolving lines → PH + UTIL excluded; MA/EQ over 0.35.
    const result = analyzeProfile(
      {
        ...perfectInput,
        payments: [],
        accounts: [account({ type: 'HOME_LOAN', creditLimitPaise: null, currentBalancePaise: 500_000n })],
      },
      rules,
    );
    const active = result.factors.filter((factor) => factor.score !== null);
    expect(active.map((factor) => factor.key).sort()).toEqual(['ENQUIRIES', 'MIX_AGE']);
    const activeWeight = active.reduce((sum, factor) => sum + factor.weight, 0);
    expect(activeWeight).toBeCloseTo(0.35, 5);
  });

  it('takes the new-to-credit path when history is under 6 months', () => {
    const result = analyzeProfile(
      { ...perfectInput, accounts: [account({ openedOn: '2026-08-01' })] },
      rules,
    );
    expect(result.available).toBe(false);
    expect(result.strength).toBeNull();
    expect(result.band).toBeNull();
    expect(result.trace[0]?.rule).toBe('NTC-001');
  });

  it('honors the explicit isNewToCredit override', () => {
    const result = analyzeProfile({ ...perfectInput, isNewToCredit: true }, rules);
    expect(result.available).toBe(false);
    expect(result.strength).toBeNull();
  });

  it('never fabricates a score for an empty profile', () => {
    const result = analyzeProfile(
      { accounts: [], payments: [], enquiries: [], asOf: AS_OF },
      rules,
    );
    expect(result.available).toBe(false);
    expect(result.strength).toBeNull();
    expect(result.band).toBeNull();
  });

  it('aggregates DQ findings from utilization, payment history, and mix & age', () => {
    const result = analyzeProfile(
      {
        ...perfectInput,
        accounts: [
          account({ id: 'no-limit', creditLimitPaise: null }),
          account({ id: 'undated', openedOn: null }),
        ],
        payments: [onTime('2026-11-21', 'no-limit')],
      },
      rules,
    );
    const rules_ = result.dqFindings.map((entry) => entry.rule);
    expect(rules_).toContain('DQ-UTIL-001');
    expect(rules_).toContain('DQ-MA-001');
  });

  it('embeds a full trace: composite entries plus every factor trace', () => {
    const result = analyzeProfile(perfectInput, rules);
    const ruleIds = result.trace.map((entry) => entry.rule);
    expect(ruleIds).toContain('PS-001');
    expect(ruleIds).toContain('PS-002');
    expect(ruleIds).toContain('UTIL-001');
    expect(ruleIds).toContain('PH-001');
    expect(ruleIds).toContain('MA-001');
    expect(ruleIds).toContain('EQ-002');
  });

  it('pins the engine version on the output', () => {
    const result = analyzeProfile(perfectInput, rules);
    expect(result.engineVersion).toBe(ENGINE_VERSION);
  });

  it('is deterministic: same input twice, deep-equal output', () => {
    expect(analyzeProfile(perfectInput, rules)).toStrictEqual(analyzeProfile(perfectInput, rules));
  });

  it('keeps strength within [0, 100] for pathological inputs (property test)', () => {
    const pathological = {
      accounts: [
        account({ currentBalancePaise: 10n ** 18n }), // over-limit by miles
        account({ id: 'wo', type: 'PERSONAL_LOAN' as const, status: 'WRITTEN_OFF' as const, statusChangeOn: '2026-01-01', openedOn: '2020-01-01' }),
      ],
      payments: [onTime('2026-11-21'), { accountId: 'card-1', dueOn: '2026-12-01', status: 'MISSED' as const }],
      enquiries: Array.from({ length: 8 }, (_, i) => enq(`c${i}`, `2026-12-0${(i % 9) + 1}`)),
      asOf: AS_OF,
    };
    const result = analyzeProfile(pathological, rules);
    if (result.strength !== null) {
      expect(result.strength).toBeGreaterThanOrEqual(0);
      expect(result.strength).toBeLessThanOrEqual(100);
    }
  });
});
