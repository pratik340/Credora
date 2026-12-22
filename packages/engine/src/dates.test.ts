/**
 * Date-helper tests: strict calendar validation for date-only ISO inputs
 * (day overflow must be rejected, never normalized) and unchanged parsing
 * for full ISO timestamps.
 */
import { describe, expect, it } from 'vitest';
import { daysBetween, monthsBetween, parseIsoDate } from './dates.js';

describe('parseIsoDate — strict date-only calendar validation', () => {
  it('rejects impossible calendar dates instead of normalizing them', () => {
    // Without strict validation the runtime silently rolls these over:
    // 2025-02-30 → 2025-03-02, 2023-02-29 → 2023-03-01, 2025-04-31 → 2025-05-01.
    for (const impossible of ['2025-02-30', '2023-02-29', '2025-04-31', '2025-13-01']) {
      expect(() => parseIsoDate(impossible), impossible).toThrowError(
        `Invalid ISO date: ${JSON.stringify(impossible)}`,
      );
    }
  });

  it('accepts valid dates including the leap day', () => {
    expect(parseIsoDate('2024-02-29').toISOString()).toBe('2024-02-29T00:00:00.000Z');
    expect(parseIsoDate('2025-02-28').toISOString()).toBe('2025-02-28T00:00:00.000Z');
  });

  it('rejects out-of-range components, not just overflow', () => {
    for (const impossible of ['2025-00-10', '2025-12-00', '2025-12-32']) {
      expect(() => parseIsoDate(impossible), impossible).toThrowError(/^Invalid ISO date:/);
    }
  });

  it('keeps full ISO timestamp parsing unchanged', () => {
    expect(parseIsoDate('2024-02-29T15:30:00.000Z').toISOString()).toBe(
      '2024-02-29T15:30:00.000Z',
    );
    expect(parseIsoDate('2026-11-21T00:00:00Z').toISOString()).toBe(
      '2026-11-21T00:00:00.000Z',
    );
  });

  it('still rejects garbage that was never parseable', () => {
    expect(() => parseIsoDate('not-a-date')).toThrowError(/^Invalid ISO date:/);
  });
});

describe('derived helpers on strict dates', () => {
  it('compute across a real leap day', () => {
    expect(monthsBetween('2024-01-15', '2024-02-15')).toBe(1);
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2); // 2024-02-29 in between
    expect(() => monthsBetween('2025-02-30', '2025-03-01')).toThrowError(/^Invalid ISO date:/);
  });
});
