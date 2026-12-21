import type { ScoreBand } from './types';

/**
 * Pure money and display helpers for the profile domain.
 * Formatting is the ONLY place paise ever becomes a float — every computation
 * stays in BigInt (blueprint §7).
 */

/** Rupee decimal string ("1500", "1500.50") → BigInt paise. Exact integer math. */
export function rupeeStringToPaise(rupees: string): bigint {
  const [wholePart = '0', paisePart = ''] = rupees.split('.');
  const paddedPaise = (paisePart + '00').slice(0, 2);
  return BigInt(wholePart) * 100n + BigInt(paddedPaise === '' ? '00' : paddedPaise);
}

/** Paise → rupees only at the formatting edge, with Indian digit grouping. */
export function formatInr(paise: bigint): string {
  const rupees = Number(paise) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(rupees);
}

/**
 * Display band for a user-entered bureau score (300–900).
 *
 * Credora's own display heuristic following the common Indian bureau banding
 * convention (training knowledge, not sourced from any bureau) — deliberately
 * separate from the engine's Profile Strength bands, which score a different
 * scale (0–100). Never used to interpret the Profile Strength composite.
 */
export function bureauScoreBand(score: number): ScoreBand {
  if (score >= 750) return 'EXCELLENT';
  if (score >= 700) return 'GOOD';
  if (score >= 650) return 'FAIR';
  if (score >= 550) return 'POOR';
  return 'BAD';
}

/** Rule trace entry for the bureau-score band derivation, shown in the UI. */
export const SCORE_BAND_TRACE_RULE = 'SCORE-BAND-001';

export function scoreBandTrace(score: number, band: ScoreBand): string {
  return `${SCORE_BAND_TRACE_RULE}: band from entered score ${score} — ≥750 EXCELLENT · 700–749 GOOD · 650–699 FAIR · 550–649 POOR · <550 BAD. Result: ${band}.`;
}
