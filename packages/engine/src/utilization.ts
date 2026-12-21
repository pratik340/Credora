import type { AccountInput, TraceEntry } from './types.js';

export const UTILIZATION_SCALE = 1_000_000n;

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

function ratioFromPaise(balance: bigint, limit: bigint): number {
  // Keep the division in BigInt space. Convert only the scaled final ratio to Number.
  const scaled = (balance * UTILIZATION_SCALE) / limit;
  return Number(scaled) / Number(UTILIZATION_SCALE);
}

export function utilization(accounts: readonly AccountInput[]): UtilizationResult {
  const dqFindings: UtilizationFinding[] = [];
  const trace: TraceEntry[] = [];

  for (const account of accounts) {
    if (isRevolving(account) && (account.creditLimitPaise === null || account.creditLimitPaise <= 0n)) {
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
  const aggregateRatio = ratioFromPaise(totalBalance, totalLimit);
  const perAccount = usable.map((account) => ({
    accountId: account.id,
    ratio: ratioFromPaise(account.currentBalancePaise!, account.creditLimitPaise!),
  }));
  const worstAccount = perAccount.reduce((worst, current) =>
    current.ratio > worst.ratio ? current : worst,
  );

  const band: UtilizationBand =
    aggregateRatio <= 0.3
      ? 'LOW'
      : aggregateRatio <= 0.5
        ? 'MODERATE'
        : aggregateRatio <= 0.9
          ? 'HIGH'
          : 'MAXED';

  trace.push({
    rule: 'UTIL-001',
    message: 'Aggregate revolving utilization uses only credit cards and BNPL accounts with positive limits and known balances.',
    inputs: {
      usableAccountCount: usable.length,
      totalBalancePaise: totalBalance.toString(),
      totalLimitPaise: totalLimit.toString(),
    },
    formula: 'sum(usable balances) / sum(usable positive limits)',
    output: aggregateRatio,
  });

  return { aggregateRatio, perAccount, worstAccount, band, dqFindings, trace };
}
