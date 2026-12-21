/**
 * Precision-safe ratio arithmetic (blueprint rev 3, §1/§7).
 *
 * Why not `Number(balance) / Number(limit)`: casting each huge BigInt to a
 * float first rounds both operands independently, so the quotient can drift
 * across a band boundary (30/50/90%) for large balances — exactly the
 * nondeterminism a rule trace must not have. safeRatio multiplies before
 * dividing, all in BigInt, and converts only the scaled integer, so the same
 * inputs produce a bit-identical ratio everywhere.
 */

/** 6 decimal places of ratio precision. */
export const RATIO_SCALE = 1_000_000n;

/**
 * Ratio of two BigInt amounts, safe for money of any magnitude.
 *
 * All intermediate math stays BigInt. The ONLY Number conversion happens on
 * the scaled integer, which is guaranteed small and integral, so it is exact.
 * Returns null (never throws) when a ratio is not representable:
 *   - denominator <= 0  (zero limit — DQ-UTIL-001 upstream; never divides)
 *   - numerator < 0     (negative balance — a DQ finding, not a ratio)
 *   - scaled > MAX_SAFE_INTEGER (unsafely large — DQ upstream)
 *
 * Max truncation error < 1e-6 (floor of the 6th decimal), deterministic
 * across runtimes. Sanity bound: scaled stays exact for any ratio below
 * ~9e9; real utilization is < ~1000, so the MAX_SAFE_INTEGER guard is a
 * belt-and-braces invariant, asserted by test.
 */
export function safeRatio(numerator: bigint, denominator: bigint): number | null {
  if (denominator <= 0n) return null;
  if (numerator < 0n) return null;
  const scaled = (numerator * RATIO_SCALE) / denominator;
  if (scaled > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(scaled) / Number(RATIO_SCALE);
}
