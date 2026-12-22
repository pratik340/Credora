import type { ReportFinding, TraceEntry } from '@credora/engine';

/**
 * Persistence-boundary sanitizer for report-check findings (locked decision
 * A3: findings-only retention). The engine's finding context and trace are
 * built for the immediate response and may carry raw report-entered values —
 * names, dates of birth, lender names. None of those may reach the database.
 *
 * This module is deny-by-default: a context key survives only if its rule
 * family explicitly allowlists it, and trace inputs survive only when they
 * are structurally incapable of carrying a user value (counts, flags, nulls —
 * never strings). The engine's reportCheck() is untouched; sanitizing here
 * means a future engine rule that adds a new context key fails closed
 * (the key is dropped) rather than leaking.
 */

/**
 * Per-rule allowlist of context keys that are safe to persist. Everything
 * else — including any key added by a future engine rule — is dropped.
 * Account ids, payment dates, status enums, and base-10 paise strings are
 * user-entered references the UI needs; names, DOBs, and lender names are
 * not allowlisted anywhere.
 */
const CONTEXT_KEYS_BY_RULE: Readonly<Record<string, readonly string[]>> = {
  'RC-DUP-001': ['firstAccountId', 'secondAccountId', 'type', 'creditLimitPaise'],
  'RC-DPD-001': ['daysLate', 'status'],
  'RC-DPD-002': ['daysLate', 'status'],
  'RC-STAT-001': ['status', 'closedOn'],
  'RC-STAT-002': ['status', 'closedOn'],
  /**
   * The personal-detail rules carry the conflicting values themselves in the
   * engine context; persistence keeps only the relationship metadata.
   */
  'RC-PERSONAL-001': ['reportNamePresent', 'profileNamePresent', 'namesDiffer'],
  'RC-PERSONAL-002': ['reportDateOfBirthPresent', 'profileDateOfBirthPresent', 'datesDiffer'],
};

/** True when a personal-detail value was actually supplied (non-empty). */
function isPresent(value: string | number | boolean | null | undefined): boolean {
  return typeof value === 'string' ? value.trim() !== '' : value !== null && value !== undefined;
}

/**
 * Safe, non-identifying context for one finding. Rule families with raw
 * values get derived relationship metadata instead; unknown rules get an
 * empty context (fail closed).
 */
export function sanitizeContext(finding: ReportFinding): Record<string, string | number | boolean | null> {
  const allowed = CONTEXT_KEYS_BY_RULE[finding.rule];
  if (!allowed) return {};

  if (finding.rule === 'RC-PERSONAL-001') {
    return {
      reportNamePresent: isPresent(finding.context['reportFullName']),
      profileNamePresent: isPresent(finding.context['profileFullName']),
      // The rule only fires on a conflict, so this is true by construction.
      namesDiffer: true,
    };
  }
  if (finding.rule === 'RC-PERSONAL-002') {
    return {
      reportDateOfBirthPresent: isPresent(finding.context['reportDateOfBirth']),
      profileDateOfBirthPresent: isPresent(finding.context['profileDateOfBirth']),
      // The rule only fires when the two dates differ as UTC instants.
      datesDiffer: true,
    };
  }

  const safe: Record<string, string | number | boolean | null> = {};
  for (const key of allowed) {
    const value = finding.context[key];
    if (value !== undefined) safe[key] = value;
  }
  return safe;
}

/**
 * Trace entries with user values stripped from `inputs`. The engine's
 * report-check trace inputs are counts and presence flags today; the
 * structural filter (no strings) keeps that true even if a future rule
 * samples a user value into the trace.
 */
export function sanitizeTrace(trace: readonly TraceEntry[]): TraceEntry[] {
  return trace.map((entry) => ({
    rule: entry.rule,
    message: entry.message,
    ...(entry.inputs === undefined
      ? {}
      : {
          inputs: Object.fromEntries(
            Object.entries(entry.inputs).filter(([, value]) => typeof value !== 'string'),
          ),
        }),
    ...(entry.formula === undefined ? {} : { formula: entry.formula }),
    ...(entry.output === undefined ? {} : { output: entry.output }),
  }));
}
