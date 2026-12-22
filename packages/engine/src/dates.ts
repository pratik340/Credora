/**
 * Pure date helpers for deterministic engine math.
 *
 * The engine never reads the clock: every date comes in as an explicit ISO
 * string input and every difference is computed against an explicit asOf.
 * Dates parse as UTC so the same input yields the same result in any
 * runtime timezone.
 */

/** Date-only ISO strings (YYYY-MM-DD): exactly four-digit year, two-digit month, two-digit day. */
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parse an ISO date string (YYYY-MM-DD or a full ISO timestamp) as UTC. Throws on garbage.
 *
 * Date-only inputs get strict calendar validation: `new Date('2025-02-30')`
 * silently normalizes day overflow to March 2 instead of failing, so the
 * parsed components are round-tripped and compared against the input — any
 * mismatch (wrong month length, non-leap Feb 29, day/month 0) throws. Full
 * ISO timestamps keep the runtime's standard parsing unchanged.
 *
 * Year 0000 (ISO 8601's proleptic-Gregorian zero year) is accepted: the
 * regex permits it, Date represents it exactly, and toISOString renders it
 * as '0000-…', so the same round-trip contract extends to it unchanged.
 */
export function parseIsoDate(iso: string): Date {
  const dateOnly = DATE_ONLY.exec(iso);
  if (dateOnly !== null) {
    // Capture groups always exist on a match; Number(undefined) is NaN only if
    // the group were optional, which this regex does not have.
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      throw new Error(`Invalid ISO date: ${JSON.stringify(iso)}`);
    }
    // Date.UTC maps years 0–99 onto 1900–1999, so construct at a fixed modern
    // leap-year anchor and shift with setUTCFullYear (which has no such
    // mapping). Normalization then exposes every impossible combination —
    // e.g. a Feb 29 anchor rolls to Mar 1 in a non-leap target year — and the
    // component comparison rejects it.
    const candidate = new Date(Date.UTC(2000, month - 1, day));
    candidate.setUTCFullYear(year);
    if (
      candidate.getUTCFullYear() !== year ||
      candidate.getUTCMonth() !== month - 1 ||
      candidate.getUTCDate() !== day
    ) {
      throw new Error(`Invalid ISO date: ${JSON.stringify(iso)}`);
    }
    return candidate;
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid ISO date: ${JSON.stringify(iso)}`);
  }
  return parsed;
}

/**
 * Whole calendar months from `fromIso` to `toIso` (to − from), floored.
 * E.g. 2024-01-31 → 2024-02-29 is 0 months; 2024-01-15 → 2024-02-15 is 1.
 */
export function monthsBetween(fromIso: string, toIso: string): number {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  let months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  if (to.getUTCDate() < from.getUTCDate()) months -= 1;
  return months;
}

/** Whole days from `fromIso` to `toIso` (to − from), floored. */
export function daysBetween(fromIso: string, toIso: string): number {
  const ms = parseIsoDate(toIso).getTime() - parseIsoDate(fromIso).getTime();
  return Math.floor(ms / 86_400_000);
}
