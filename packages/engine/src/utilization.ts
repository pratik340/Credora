/**
 * Credit utilization factor (blueprint rev 3, §1).
 *
 * ONLY revolving accounts (credit card / BNPL) with a valid positive limit
 * AND a known balance participate — as numerator and denominator both.
 * A card/BNPL with a null or zero limit is a data-quality finding
 * (DQ-UTIL-001), not a 0-limit account: it is excluded from the ratio AND
 * its balance is excluded from the aggregate numerator, so a broken record
 * can never skew the ratio. A missing balance is DQ-UTIL-002.
 *
 * Every ratio goes through safeRatio() — BigInt-only math, one exact small
 * Number conversion (blueprint rev 3 precision contract).
 *
 * Bands (Credora heuristics): ≤30% LOW · 30–50% MODERATE · 50–90% HIGH ·
 * >90% MAXED. A balance above limit is allowed and lands in MAXED.
 * Term loans never appear here — they contribute via EMI burden, not ratio.
 */
import { safeRatio } from './safe-ratio.js';
import type { EngineRules } from './rules.js';
import type { AccountInput, TraceEntry } from './types.js';

export type UtilizationBand = 'NONE' | 'LOW' | 'MODERATE' | 'HIGH' | 'MAXED';

export interface UtilizationFinding {
  rule: 'DQ-UTIL-001' | 'DQ-UTIL-002';
  accountId: string;
  message: string;
}

export interface UtilizationResult {
  /** Ratio, not percentage: 0.3 means 30%. Null when no usable revolving lines exist. */
  aggregateRatio: number | null;
  perAccount: Array<{ accountId: string; ratio: number }>;
  worstAccount: { accountId: string; ratio: number } | null;
  band: UtilizationBand;
  dqFindings: UtilizationFinding[];
  trace: TraceEntry[];
}

const isRevolving = (account: AccountInput): boolean =>
  account.type === 'CREDIT_CARD' || account.type === 'BNPL';

export function utilization(
  accounts: readonly AccountInput[],
  rules: EngineRules,
): UtilizationResult {
  const dqFindings: UtilizationFinding[] = [];
  const trace: TraceEntry[] = [];

  for (const account of accounts) {
    if (isRevolving(account) && !(account.creditLimitPaise !== null && account.creditLimitPaise > 0n)) {
      dqFindings.push({
        rule: 'DQ-UTIL-001',
        accountId: account.id,
        message: 'Revolving account has no usable positive credit limit; excluded from utilization.',
      });
    }
    if (isRevolving(account) && account.currentBalancePaise === null) {
      dqFindings.push({
        rule: 'DQ-UTIL-002',
        accountId: account.id,
        message: 'Revolving account balance is missing; excluded from utilization until entered.',
      });
    }
  }

  const usable = accounts.filter(
    (account) =>
      isRevolving(account) &&
      account.creditLimitPaise !== null &&
      account.creditLimitPaise > 0n &&
      account.currentBalancePaise !== null,
  );

  if (usable.length === 0) {
    trace.push({
      rule: 'UTIL-001',
      message: 'No revolving accounts with a valid positive limit and a known balance.',
      formula: 'aggregateRatio = null when usable revolving account count = 0',
      output: null,
    });
    return {
      aggregateRatio: null,
      perAccount: [],
      worstAccount: null,
      band: 'NONE',
      dqFindings,
      trace,
    };
  }

  const totalLimit = usable.reduce((sum, account) => sum + account.creditLimitPaise!, 0n);
  const totalBalance = usable.reduce((sum, account) => sum + account.currentBalancePaise!, 0n);
  const aggregateRatio = safeRatio(totalBalance, totalLimit);
  const perAccount = usable.flatMap((account) => {
    const ratio = safeRatio(account.currentBalancePaise!, account.creditLimitPaise!);
    // safeRatio can only return null here for a negative balance or an
    // unsafely huge ratio; either is a data problem, not a ratio — surface
    // it as a DQ finding and drop the account rather than fabricate a value.
    if (ratio === null) {
      dqFindings.push({
        rule: 'DQ-UTIL-002',
        accountId: account.id,
        message: 'Account balance/limit pair has no representable ratio (negative balance or out-of-range magnitude); excluded.',
      });
      return [];
    }
    return [{ accountId: account.id, ratio }];
  });
  const worstAccount =
    perAccount.length > 0
      ? perAccount.reduce((worst, current) => (current.ratio > worst.ratio ? current : worst))
      : null;

  const band =
    aggregateRatio !== null ? utilBand(aggregateRatio, rules) : ('NONE' as const);

  trace.push({
    rule: 'UTIL-001',
    message:
      'Aggregate revolving utilization uses only credit cards and BNPL accounts with positive limits and known balances.',
    inputs: {
      usableAccountCount: usable.length,
      totalBalancePaise: totalBalance.toString(),
      totalLimitPaise: totalLimit.toString(),
    },
    formula: 'sum(usable balances) / sum(usable positive limits) via safeRatio (scaled BigInt)',
    output: aggregateRatio,
  });
  trace.push({
    rule: 'UTIL-002',
    message: 'Utilization band from the aggregate ratio.',
    inputs: { aggregateRatio },
    formula: '≤0.3 LOW · ≤0.5 MODERATE · ≤0.9 HIGH · >0.9 MAXED',
    output: band,
  });

  return { aggregateRatio, perAccount, worstAccount, band, dqFindings, trace };
}

export function utilBand(aggregateRatio: number, rules: EngineRules): UtilizationBand {
  const bands = rules.utilizationBands;
  if (aggregateRatio <= bands.lowMax) return 'LOW';
  if (aggregateRatio <= bands.moderateMax) return 'MODERATE';
  if (aggregateRatio <= bands.highMax) return 'HIGH';
  return 'MAXED';
}
