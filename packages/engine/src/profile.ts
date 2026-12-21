/**
 * Credora Profile Strength composite (blueprint rev 3, §5).
 *
 * Weights: PH 0.35 · UTIL 0.30 · MA 0.20 · EQ 0.15. An excluded factor's
 * weight is redistributed proportionally across the remaining factors.
 * Bands: ≥80 EXCELLENT · 65–79 GOOD · 50–64 FAIR · 35–49 POOR · <35 BAD.
 *
 * New-to-credit guard: fewer than minHistoryMonths of history ⇒ no
 * composite, no band, guidance instead — never a fabricated score.
 *
 * This is Credora's own transparent heuristic. It is NOT a bureau score,
 * never rendered on the 300–900 scale, and never converted to or from one.
 */
import { enquiries } from './enquiries.js';
import { monthsBetween } from './dates.js';
import { mixAge } from './mix-age.js';
import { paymentHistory } from './payment-history.js';
import { ENGINE_VERSION, type EngineRules } from './rules.js';
import { utilization } from './utilization.js';
import type {
  AccountInput,
  EnquiryInput,
  PaymentInput,
  TraceEntry,
} from './types.js';

export type FactorKey = 'PAYMENT_HISTORY' | 'UTILIZATION' | 'MIX_AGE' | 'ENQUIRIES';

export interface FactorResult {
  key: FactorKey;
  /** 0..1, or null when excluded. */
  score: number | null;
  weight: number;
  /** Plain-language exclusion reason when the factor is excluded. */
  excluded?: string;
  evidence: string;
}

export type ScoreBand = 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR' | 'BAD';

export interface ProfileInput {
  accounts: readonly AccountInput[];
  payments: readonly PaymentInput[];
  enquiries: readonly EnquiryInput[];
  /** Explicit as-of date (ISO) — the engine never reads the clock. */
  asOf: string;
  /** Explicit new-to-credit override; otherwise derived from history length. */
  isNewToCredit?: boolean;
}

export interface ProfileAnalysis {
  /** false ⇒ new-to-credit path: strength and band are null. */
  available: boolean;
  /** 0..100 'Credora Profile Strength' — NOT a bureau score. */
  strength: number | null;
  band: ScoreBand | null;
  factors: FactorResult[];
  /** Full audit trail: rule id, inputs, formula, output for every number. */
  trace: TraceEntry[];
  /** Aggregated data-quality findings across factors. */
  dqFindings: TraceEntry[];
  engineVersion: string;
}

export function analyzeProfile(input: ProfileInput, rules: EngineRules): ProfileAnalysis {
  const trace: TraceEntry[] = [];
  const dqFindings: TraceEntry[] = [];

  // New-to-credit guard (NTC-001): history measured from the oldest dated
  // account. An explicit isNewToCredit override wins.
  const historyMonths = oldestHistoryMonths(input.accounts, input.asOf);
  const isNewToCredit = input.isNewToCredit ?? historyMonths < rules.minHistoryMonths;
  if (isNewToCredit) {
    trace.push({
      rule: 'NTC-001',
      message:
        'No Profile Strength: fewer than ' +
        rules.minHistoryMonths +
        ' months of credit history. Guidance is shown instead of a score.',
      inputs: { asOf: input.asOf, historyMonths, minHistoryMonths: rules.minHistoryMonths },
      formula: 'available = false when historyMonths < minHistoryMonths',
      output: false,
    });
    return {
      available: false,
      strength: null,
      band: null,
      factors: [],
      trace,
      dqFindings,
      engineVersion: ENGINE_VERSION,
    };
  }

  const util = utilization(input.accounts, rules);
  const ph = paymentHistory(input.accounts, input.payments, input.asOf, rules);
  const ma = mixAge(input.accounts, input.asOf, rules);
  const eq = enquiries(input.enquiries, input.asOf, rules);
  dqFindings.push(
    ...util.dqFindings.map(
      (finding): TraceEntry => ({
        rule: finding.rule,
        message: finding.message,
        inputs: { accountId: finding.accountId },
        output: null,
      }),
    ),
  );
  dqFindings.push(...ph.trace.filter((entry) => entry.rule.startsWith('DQ-')));
  dqFindings.push(...ma.trace.filter((entry) => entry.rule.startsWith('DQ-')));

  const factors: FactorResult[] = [
    {
      key: 'PAYMENT_HISTORY',
      score: ph.score,
      weight: rules.weights.paymentHistory,
      excluded: ph.score === null ? 'No payments in the trailing window' : undefined,
      evidence: ph.trace[ph.trace.length - 1]?.message ?? '',
    },
    {
      key: 'UTILIZATION',
      score: util.aggregateRatio === null ? null : utilScore(util.aggregateRatio),
      weight: rules.weights.utilization,
      excluded: util.aggregateRatio === null ? 'No usable revolving credit lines' : undefined,
      evidence: util.band === 'NONE' ? 'No revolving credit in use' : `Aggregate utilization band: ${util.band}`,
    },
    {
      key: 'MIX_AGE',
      score: ma.score,
      weight: rules.weights.mixAge,
      excluded: ma.score === null ? 'No dated accounts for credit age' : undefined,
      evidence: ma.trace[ma.trace.length - 1]?.message ?? '',
    },
    {
      key: 'ENQUIRIES',
      score: eq.score,
      weight: rules.weights.enquiries,
      evidence: `${eq.groupedCountInWindow} grouped hard enquiries in the trailing window`,
    },
  ];

  // Renormalization: an excluded factor's weight is redistributed
  // proportionally across the remaining factors.
  const active = factors.filter((factor) => factor.score !== null);
  const activeWeight = active.reduce((sum, factor) => sum + factor.weight, 0);
  if (active.length === 0 || activeWeight === 0) {
    trace.push({
      rule: 'PS-EXCLUDED',
      message: 'No factor is scoreable; no Profile Strength can be produced.',
      inputs: { asOf: input.asOf },
      output: null,
    });
    return {
      available: false,
      strength: null,
      band: null,
      factors,
      trace,
      dqFindings,
      engineVersion: ENGINE_VERSION,
    };
  }

  const strength =
    active.reduce((sum, factor) => sum + (factor.score ?? 0) * (factor.weight / activeWeight), 0) *
    100;
  const band = bandOf(strength, rules);

  trace.push({
    rule: 'PS-001',
    message: 'Credora Profile Strength: weighted factor composite with proportional renormalization.',
    inputs: {
      asOf: input.asOf,
      activeFactors: active.map((factor) => factor.key).join(','),
      activeWeight: Number(activeWeight.toFixed(6)),
    },
    formula: 'strength = Σ score·(weight/activeWeight) × 100',
    output: Number(strength.toFixed(6)),
  });
  trace.push({
    rule: 'PS-002',
    message: 'Profile Strength band.',
    inputs: { strength: Number(strength.toFixed(6)) },
    formula: '≥80 EXCELLENT · 65–79 GOOD · 50–64 FAIR · 35–49 POOR · <35 BAD',
    output: band,
  });

  return {
    available: true,
    strength,
    band,
    factors,
    trace: [...trace, ...util.trace, ...ph.trace, ...ma.trace, ...eq.trace],
    dqFindings,
    engineVersion: ENGINE_VERSION,
  };
}

/** Utilization factor score: linear, monotonic, continuous at band edges. */
function utilScore(ratio: number): number {
  // score = clamp(1 − ratio, 0, 1): 0.3 → 0.7, 0.5 → 0.5, 0.9 → 0.1.
  return Math.min(1, Math.max(0, 1 - ratio));
}

function bandOf(strength: number, rules: EngineRules): ScoreBand {
  const bands = rules.strengthBands;
  if (strength >= bands.excellentMin) return 'EXCELLENT';
  if (strength >= bands.goodMin) return 'GOOD';
  if (strength >= bands.fairMin) return 'FAIR';
  if (strength >= bands.poorMin) return 'POOR';
  return 'BAD';
}

function oldestHistoryMonths(accounts: readonly AccountInput[], asOf: string): number {
  let oldest: number | null = null;
  for (const account of accounts) {
    if (!account.openedOn) continue;
    const months = monthsBetween(account.openedOn, asOf);
    if (oldest === null || months > oldest) oldest = months;
  }
  return oldest ?? 0;
}
