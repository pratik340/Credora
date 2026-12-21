import { describe, expect, it } from 'vitest';
import { RATIO_SCALE, safeRatio } from './safe-ratio.js';

describe('safeRatio (blueprint rev 3, §1/§7)', () => {
  it('computes exact ratios for ordinary amounts', () => {
    expect(safeRatio(30_000n, 100_000n)).toBe(0.3);
    expect(safeRatio(1n, 3n)).toBeCloseTo(1 / 3, 6);
  });

  it('returns null for zero, negative, or missing denominators', () => {
    expect(safeRatio(10n, 0n)).toBeNull();
    expect(safeRatio(10n, -5n)).toBeNull();
  });

  it('returns null for negative numerators (a DQ finding, not a ratio)', () => {
    expect(safeRatio(-1n, 100n)).toBeNull();
  });

  it('stays exact at 2^53-scale magnitudes where float division would drift', () => {
    // Both operands exceed 2^53; Number(a)/Number(b) rounds each first.
    const a = 2n ** 53n + 1n;
    const b = 2n ** 53n;
    // BigInt math: scaled = ((2^53+1) × 10^6) / 2^53 = 10^6 + tiny → 1_000_000.
    expect(safeRatio(a, b)).toBe(1.0);
  });

  it('caps truncation error below 1e-6', () => {
    const exact = 1n / 3n === 0n ? null : Number((1n * RATIO_SCALE) / 3n) / Number(RATIO_SCALE);
    expect(safeRatio(1n, 3n)).toBeCloseTo(exact ?? 1 / 3, 6);
    // Independent bound: any ratio must be within 1e-6 of the true quotient.
    const cases: Array<[bigint, bigint]> = [
      [7n, 13n],
      [123_456n, 999_983n],
      [1n, 7n],
    ];
    for (const [n, d] of cases) {
      const value = safeRatio(n, d)!;
      const truth = Number(n) / Number(d);
      expect(Math.abs(value - truth)).toBeLessThan(1e-6 + 1e-12);
    }
  });

  it('returns null past MAX_SAFE_INTEGER on the scaled value (guard invariant)', () => {
    // scaled = n × 10^6 / d > 2^53 − 1 requires n/d > ~9e12 — far beyond real
    // utilization; exercise the guard directly with a contrived ratio.
    const n = 10n ** 18n;
    const d = 100n; // n/d = 1e16 → scaled = 1e22 > MAX_SAFE_INTEGER
    expect(safeRatio(n, d)).toBeNull();
  });

  it('handles a zero numerator (fully paid card)', () => {
    expect(safeRatio(0n, 100_000n)).toBe(0);
  });
});
