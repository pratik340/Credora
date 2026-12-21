/**
 * Pure date helpers for deterministic engine math.
 *
 * The engine never reads the clock: every date comes in as an explicit ISO
 * string input and every difference is computed against an explicit asOf.
 * Dates parse as UTC so the same input yields the same result in any
 * runtime timezone.
 */

/** Parse an ISO date string (YYYY-MM-DD or a full ISO timestamp) as UTC. Throws on garbage. */
export function parseIsoDate(iso: string): Date {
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
