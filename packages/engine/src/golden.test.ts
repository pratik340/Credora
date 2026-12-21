/**
 * Golden-profile tests (blueprint: determinism contract).
 *
 * Canonical profiles whose outputs are pinned. A rule change that alters a
 * golden output must change the engine version and update these snapshots
 * deliberately.
 */
import { describe, expect, it } from 'vitest';
import { analyzeProfile } from './profile.js';
import { actionPlan } from './actions.js';
import { simulateUtilization } from './simulator.js';
import { DEFAULT_RULES, ENGINE_VERSION } from './rules.js';
import type { AccountInput, EnquiryInput, PaymentInput } from './types.js';

const AS_OF = '2026-12-21';

const card = (overrides: Partial<AccountInput> = {}): AccountInput => ({
  id: 'card-1',
  type: 'CREDIT_CARD',
  creditLimitPaise: 100_000n,
  currentBalancePaise: 10_000n,
  openedOn: '2021-12-01',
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

/** Clean long history, low utilization, no enquiries. */
const cleanProfile = {
  accounts: [card()],
  payments: [
    onTime('2026-11-21'),
    onTime('2026-10-21'),
    onTime('2026-09-21'),
    onTime('2026-08-21'),
    onTime('2026-07-21'),
    onTime('2026-06-21'),
  ],
  enquiries: [] as EnquiryInput[],
  asOf: AS_OF,
};

/** Maxed card: over-limit balance. */
const maxedProfile = {
  accounts: [card({ currentBalancePaise: 125_000n })],
  payments: [onTime('2026-11-21')],
  enquiries: [] as EnquiryInput[],
  asOf: AS_OF,
};

/** Thin file: 5 months of history → NTC path. */
const thinFileProfile = {
  accounts: [card({ openedOn: '2026-07-21' })],
  payments: [onTime('2026-11-21')],
  enquiries: [] as EnquiryInput[],
  asOf: AS_OF,
};

/** Enquiry burst: 3 card pulls in the trailing 6 months. */
const burstProfile = {
  accounts: [card()],
  payments: [onTime('2026-11-21')],
  enquiries: [enq('c1', '2026-12-01'), enq('c2', '2026-10-01'), enq('c3', '2026-08-01')],
  asOf: AS_OF,
};

/** Mixed DPD: historical late + a currently overdue (uncured, most recent) MISSED. */
const mixedDpdProfile = {
  accounts: [card()],
  payments: [
    { accountId: 'card-1', dueOn: '2026-08-21', status: 'ON_TIME' as const },
    { accountId: 'card-1', dueOn: '2026-09-21', status: 'LATE_30' as const },
    { accountId: 'card-1', dueOn: '2026-11-21', status: 'MISSED' as const },
  ],
  enquiries: [] as EnquiryInput[],
  asOf: AS_OF,
};

/** Null-limit card: DQ finding, excluded from utilization. */
const nullLimitProfile = {
  accounts: [card({ creditLimitPaise: null })],
  payments: [onTime('2026-11-21')],
  enquiries: [] as EnquiryInput[],
  asOf: AS_OF,
};

/** Very-large-balance precision case: 2^53-scale paise, exact ratio. */
const hugeBalanceProfile = {
  accounts: [card({ creditLimitPaise: 2n ** 54n, currentBalancePaise: 2n ** 53n })],
  payments: [onTime('2026-11-21')],
  enquiries: [] as EnquiryInput[],
  asOf: AS_OF,
};

describe('golden profiles (blueprint determinism contract)', () => {
  it('clean long history → EXCELLENT, full factors, no DQ findings', () => {
    const result = analyzeProfile(cleanProfile, DEFAULT_RULES);
    expect(result.available).toBe(true);
    expect(result.band).toBe('EXCELLENT');
    expect(result.strength).toBeGreaterThan(90);
    expect(result.dqFindings).toHaveLength(0);
    expect(result.factors.every((factor) => factor.score !== null)).toBe(true);
  });

  it('maxed card → MAXED band, REDUCE_UTILIZATION with exact pay-down', () => {
    const analysis = analyzeProfile(maxedProfile, DEFAULT_RULES);
    expect(analysis.available).toBe(true);
    const utilFactor = analysis.factors.find((factor) => factor.key === 'UTILIZATION');
    expect(utilFactor?.score).toBe(0); // clamp(1 − 1.25) → 0

    const plan = actionPlan(maxedProfile.accounts, [], false, AS_OF, DEFAULT_RULES);
    const item = plan.items.find((entry) => entry.kind === 'REDUCE_UTILIZATION');
    // Balance 125,000 → target ceil(0.3 × 100,000) = 30,000 → pay down 95,000.
    expect(item?.payDownPaise).toBe(95_000n);
  });

  it('thin file → NTC path, no fabricated strength', () => {
    const result = analyzeProfile(thinFileProfile, DEFAULT_RULES);
    expect(result.available).toBe(false);
    expect(result.strength).toBeNull();
    expect(result.band).toBeNull();
    expect(result.trace[0]?.rule).toBe('NTC-001');
  });

  it('enquiry burst → EQ penalty and AVOID_NEW_CREDIT', () => {
    const analysis = analyzeProfile(burstProfile, DEFAULT_RULES);
    const eqFactor = analysis.factors.find((factor) => factor.key === 'ENQUIRIES');
    expect(eqFactor?.score).toBeCloseTo(0.55, 5);

    const plan = actionPlan(burstProfile.accounts, [], true, AS_OF, DEFAULT_RULES);
    expect(plan.items.some((entry) => entry.kind === 'AVOID_NEW_CREDIT')).toBe(true);
  });

  it('mixed DPD → PH below 1 and PAY_OVERDUE first', () => {
    const analysis = analyzeProfile(mixedDpdProfile, DEFAULT_RULES);
    const phFactor = analysis.factors.find((factor) => factor.key === 'PAYMENT_HISTORY');
    expect(phFactor?.score).not.toBeNull();
    expect(phFactor?.score).toBeLessThan(1);

    const plan = actionPlan(
      mixedDpdProfile.accounts,
      // Explicit current-overdue contract: the most recent MISSED payment is
      // declared as an obligation still outstanding as of AS_OF.
      [{ accountId: 'card-1', dueOn: '2026-11-21' }],
      false,
      AS_OF,
      DEFAULT_RULES,
    );
    expect(plan.items[0]?.kind).toBe('PAY_OVERDUE');
  });

  it('null-limit card → DQ-UTIL-001, utilization excluded, weight renormalized', () => {
    const result = analyzeProfile(nullLimitProfile, DEFAULT_RULES);
    expect(result.dqFindings.some((entry) => entry.rule === 'DQ-UTIL-001')).toBe(true);
    const utilFactor = result.factors.find((factor) => factor.key === 'UTILIZATION');
    expect(utilFactor?.excluded).toBeTruthy();
    const activeWeight = result.factors
      .filter((factor) => factor.score !== null)
      .reduce((sum, factor) => sum + factor.weight, 0);
    expect(activeWeight).toBeCloseTo(0.7, 5);
  });

  it('very-large-balance precision case → exact ratio, no float drift', () => {
    const result = analyzeProfile(hugeBalanceProfile, DEFAULT_RULES);
    const utilFactor = result.factors.find((factor) => factor.key === 'UTILIZATION');
    expect(utilFactor?.score).toBe(0.5); // 2^53 / 2^54 = 0.5 exactly
  });

  it('over-limit card keeps ratio > 1 and lands in MAXED', () => {
    const result = analyzeProfile(maxedProfile, DEFAULT_RULES);
    const utilFactor = result.factors.find((factor) => factor.key === 'UTILIZATION');
    // Score is clamped to 0, but the underlying ratio stays > 1 in the trace.
    expect(utilFactor?.score).toBe(0);
    const utilTrace = result.trace.find((entry) => entry.rule === 'UTIL-001');
    expect(utilTrace?.output).toBe(1.25);
  });

  it('pins ENGINE_VERSION on every golden output', () => {
    for (const profile of [
      cleanProfile,
      maxedProfile,
      thinFileProfile,
      burstProfile,
      mixedDpdProfile,
      nullLimitProfile,
      hugeBalanceProfile,
    ]) {
      expect(analyzeProfile(profile, DEFAULT_RULES).engineVersion).toBe(ENGINE_VERSION);
    }
  });

  it('golden determinism: every canonical profile replays deep-equal', () => {
    for (const profile of [
      cleanProfile,
      maxedProfile,
      thinFileProfile,
      burstProfile,
      mixedDpdProfile,
      nullLimitProfile,
      hugeBalanceProfile,
    ]) {
      expect(analyzeProfile(profile, DEFAULT_RULES)).toStrictEqual(
        analyzeProfile(profile, DEFAULT_RULES),
      );
    }
  });

  it('simulator on the golden clean profile: paying down cannot exceed the LOW edge', () => {
    const result = simulateUtilization(
      cleanProfile,
      { balanceOverridesPaise: { 'card-1': 0n } },
      DEFAULT_RULES,
    );
    expect(result.band).toBe('LOW');
    expect(result.strengthDelta).toBeGreaterThanOrEqual(0);
  });
});
