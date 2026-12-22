/**
 * Credit report health checker (blueprint rev 3 module table; P4 audit Part 2).
 *
 * Pure, deterministic checks over STRUCTURED, USER-ENTERED report data — the
 * details the user adds from their downloaded report. The checker identifies
 * INTERNAL INCONSISTENCIES in what was supplied. It NEVER verifies anything
 * against a credit bureau and must never imply otherwise: every finding is an
 * observed inconsistency for the user to confirm or dismiss, never a confirmed
 * factual error (the MVP has no external source of truth to confirm against).
 *
 * Same input ⇒ same findings in the same order, forever. No clock, no
 * randomness, no side effects, no mutation of the caller's input.
 */
import { parseIsoDate } from './dates.js';
import { ENGINE_VERSION, type EngineRules } from './rules.js';
import type { AccountStatus, AccountType, PaymentStatus, TraceEntry } from './types.js';

/** Rule IDs in the RC-xxx namespace — stable identifiers, never renumbered. */
export type ReportFindingRule =
  | 'RC-DUP-001'
  | 'RC-DPD-001'
  | 'RC-DPD-002'
  | 'RC-STAT-001'
  | 'RC-STAT-002'
  | 'RC-PERSONAL-001'
  | 'RC-PERSONAL-002';

export type ReportFindingCategory =
  | 'DUPLICATE_ACCOUNT'
  | 'DPD_ANOMALY'
  | 'STATUS_CONFLICT'
  | 'PERSONAL_DETAILS';

/**
 * Severity is advisory weight, NOT a verification verdict:
 * HIGH — contradicts a core identity or repayment fact;
 * MEDIUM — likely a data error worth fixing;
 * LOW — possible variation, surface for review.
 */
export type ReportFindingSeverity = 'HIGH' | 'MEDIUM' | 'LOW';

/**
 * Every finding the engine emits is an OBSERVED_INCONSISTENCY: the supplied
 * data contradicts itself. CONFIRMED_ERROR is reserved for a future path with
 * an external source of truth; the engine has none and never emits it.
 */
export type ReportFindingKind = 'OBSERVED_INCONSISTENCY' | 'CONFIRMED_ERROR';

/** Where the finding lives, expressed with the input's own stable identifiers — never array positions. */
export interface ReportFindingLocator {
  section: 'PERSONAL_DETAILS' | 'ACCOUNTS' | 'PAYMENTS' | 'ENQUIRIES';
  /** The primary account's stable id exactly as supplied in the input. */
  accountId?: string;
  /** Other account(s) involved, e.g. the suspected duplicate counterpart. */
  relatedAccountIds?: readonly string[];
  /** Identifies the payment within the account when the finding is payment-level. */
  paymentDueOn?: string;
  /** The specific field the finding is about, when it is field-level. */
  field?: 'fullName' | 'dateOfBirth' | 'status' | 'closedOn' | 'daysLate';
}

export interface ReportFinding {
  rule: ReportFindingRule;
  kind: ReportFindingKind;
  category: ReportFindingCategory;
  severity: ReportFindingSeverity;
  /** Plain-language explanation; always frames the fix as correcting the entered data. */
  message: string;
  locator: ReportFindingLocator;
  /** Structured context explaining why the rule triggered. Money travels as base-10 paise strings. */
  context: Readonly<Record<string, string | number | boolean | null>>;
}

/** Personal details — as printed on the report on one side, the user's own record on the other. */
export interface ReportPersonalDetails {
  fullName?: string | null;
  /** ISO date (YYYY-MM-DD); the app-side schema validates the format before the engine sees it. */
  dateOfBirth?: string | null;
}

/**
 * One account line as the user entered it from their downloaded report.
 * Unlike the scoring `AccountInput`, a report line always states a status, so
 * it is required here. ISO dates; missing/unknown values stay null.
 */
export interface ReportAccountInput {
  id: string;
  type: AccountType;
  status: AccountStatus;
  lender?: string | null;
  creditLimitPaise: bigint | null;
  currentBalancePaise: bigint | null;
  openedOn?: string | null;
  /** ISO date the report shows the account closed/settled/written off, when present. */
  closedOn?: string | null;
}

export interface ReportPaymentInput {
  /** Owning account's stable id exactly as supplied in the input. */
  accountId: string;
  dueOn: string;
  status: PaymentStatus;
  /** Days past due as printed on the report; null/omitted = not reported. */
  daysLate?: number | null;
}

export interface ReportCheckInput {
  /** The personal details exactly as printed on the downloaded report. */
  reportPersonal: ReportPersonalDetails;
  /** The user's own record to compare the report's personal details against. */
  profilePersonal: ReportPersonalDetails;
  accounts: readonly ReportAccountInput[];
  payments: readonly ReportPaymentInput[];
}

export interface ReportCheckResult {
  findings: ReportFinding[];
  /** Audit trail: what each rule family checked and how many findings it produced. */
  trace: TraceEntry[];
  engineVersion: string;
}

/** Lowercase, single-spaced, trimmed — enough to ignore case/spacing noise, nothing more. */
function normalizeText(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeLender(lender: string | null | undefined): string | null {
  if (lender === null || lender === undefined) return null;
  const normalized = normalizeText(lender);
  return normalized === '' ? null : normalized;
}

function normalizedTokens(fullName: string): string[] {
  return normalizeText(fullName).split(' ').filter((token) => token !== '');
}

function sameTokenSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((token, index) => token === sortedB[index]);
}

function isTokenPrefix(shorter: readonly string[], longer: readonly string[]): boolean {
  return shorter.length <= longer.length && shorter.every((token, index) => token === longer[index]);
}

/**
 * Names conflict only when neither is a variant of the other: equal token sets
 * (order swaps are common on reports) and token-prefixes ("Pavan" vs
 * "Pavan Shinde") are NOT conflicts — flagging them would be a false positive.
 */
function namesConflict(reportName: string, profileName: string): boolean {
  const reportTokens = normalizedTokens(reportName);
  const profileTokens = normalizedTokens(profileName);
  if (reportTokens.length === 0 || profileTokens.length === 0) return false;
  if (sameTokenSet(reportTokens, profileTokens)) return false;
  if (isTokenPrefix(reportTokens, profileTokens) || isTokenPrefix(profileTokens, reportTokens)) {
    return false;
  }
  return true;
}

function findDuplicateAccounts(
  accounts: readonly ReportAccountInput[],
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  for (let i = 0; i < accounts.length; i++) {
    const first = accounts[i];
    if (first === undefined) continue;
    for (let j = i + 1; j < accounts.length; j++) {
      const second = accounts[j];
      if (second === undefined) continue;
      // Same lender AND type AND equal reported limit — a limit is required on
      // both sides; missing data is never treated as matching data.
      if (
        first.type !== second.type ||
        first.lender === null ||
        first.lender === undefined ||
        second.lender === null ||
        second.lender === undefined ||
        normalizeLender(first.lender) !== normalizeLender(second.lender) ||
        normalizeLender(first.lender) === null ||
        first.creditLimitPaise === null ||
        second.creditLimitPaise === null ||
        first.creditLimitPaise !== second.creditLimitPaise
      ) {
        continue;
      }
      findings.push({
        rule: 'RC-DUP-001',
        kind: 'OBSERVED_INCONSISTENCY',
        category: 'DUPLICATE_ACCOUNT',
        severity: 'MEDIUM',
        message:
          'Two accounts share the same lender, product type and credit limit, so one may be the other reported twice. Compare them against your downloaded report and correct or remove the duplicate entry if it is wrong.',
        locator: {
          section: 'ACCOUNTS',
          accountId: first.id,
          relatedAccountIds: [second.id],
        },
        context: {
          firstAccountId: first.id,
          secondAccountId: second.id,
          type: first.type,
          lender: first.lender,
          creditLimitPaise: first.creditLimitPaise.toString(10),
        },
      });
    }
  }
  return findings;
}

function findDpdAnomalies(
  payments: readonly ReportPaymentInput[],
  rules: EngineRules,
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  for (const payment of payments) {
    if (payment.daysLate === null || payment.daysLate === undefined) continue;
    const daysLate = payment.daysLate;
    if (!Number.isInteger(daysLate) || daysLate < 0) {
      findings.push({
        rule: 'RC-DPD-002',
        kind: 'OBSERVED_INCONSISTENCY',
        category: 'DPD_ANOMALY',
        severity: 'MEDIUM',
        message:
          'The days-past-due value for this payment is not a whole number of 0 or more, which a report cannot show. Please correct it from your downloaded report.',
        locator: {
          section: 'PAYMENTS',
          accountId: payment.accountId,
          paymentDueOn: payment.dueOn,
          field: 'daysLate',
        },
        context: { daysLate: jsonSafeDaysLate(daysLate), status: payment.status },
      });
      continue;
    }
    const bucket = rules.dpdBuckets[payment.status];
    // MISSED has no daysLate expectation (never paid) — nothing to check.
    if (bucket === null || bucket === undefined) continue;
    if (daysLate < bucket.min || (bucket.max !== null && daysLate > bucket.max)) {
      const maxLabel = bucket.max === null ? `${bucket.min} or more` : `${bucket.min}–${bucket.max}`;
      findings.push({
        rule: 'RC-DPD-001',
        kind: 'OBSERVED_INCONSISTENCY',
        category: 'DPD_ANOMALY',
        severity: 'HIGH',
        message: `The payment is marked ${payment.status}, which covers ${maxLabel} day(s) past due, but the days-past-due value is ${daysLate}. The status and the days-past-due value contradict each other — one of them is wrong. Please correct it from your downloaded report.`,
        locator: {
          section: 'PAYMENTS',
          accountId: payment.accountId,
          paymentDueOn: payment.dueOn,
          field: 'daysLate',
        },
        context: { daysLate, status: payment.status },
      });
    }
  }
  return findings;
}

/**
 * NaN/±Infinity serialize to null in JSON, which would silently erase the
 * invalid value a finding is about. Non-finite values travel as their literal
 * string ('NaN' | 'Infinity' | '-Infinity'); finite values stay numbers.
 */
function jsonSafeDaysLate(daysLate: number): number | string {
  return Number.isFinite(daysLate) ? daysLate : String(daysLate);
}

function findStatusConflicts(
  accounts: readonly ReportAccountInput[],
  payments: readonly ReportPaymentInput[],
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  for (const account of accounts) {
    // Closure date reported while the account still shows ACTIVE.
    if (account.status === 'ACTIVE' && account.closedOn !== null && account.closedOn !== undefined) {
      findings.push({
        rule: 'RC-STAT-001',
        kind: 'OBSERVED_INCONSISTENCY',
        category: 'STATUS_CONFLICT',
        severity: 'MEDIUM',
        message:
          'This account is shown as ACTIVE but also carries a closure date. A closed account should not still be open — one of the two entries is wrong. Please check both against your downloaded report.',
        locator: {
          section: 'ACCOUNTS',
          accountId: account.id,
          field: 'status',
        },
        context: { status: account.status, closedOn: account.closedOn },
      });
    }
    // A closed/settled/written-off account must not carry payments due after
    // its closure date — that reads like the account is still live. Needs the
    // closure date; without it there is not enough information to compare.
    if (account.status !== 'ACTIVE' && account.closedOn !== null && account.closedOn !== undefined) {
      const closedAt = parseIsoDate(account.closedOn).getTime();
      for (const payment of payments) {
        if (payment.accountId !== account.id) continue;
        if (parseIsoDate(payment.dueOn).getTime() > closedAt) {
          findings.push({
            rule: 'RC-STAT-002',
            kind: 'OBSERVED_INCONSISTENCY',
            category: 'STATUS_CONFLICT',
            severity: 'MEDIUM',
            message: `This account is ${account.status}, but a payment is due after its closure date (${account.closedOn}). A closed account should not have later payments — the status or the payment dates are wrong. Please check both against your downloaded report.`,
            locator: {
              section: 'PAYMENTS',
              accountId: account.id,
              paymentDueOn: payment.dueOn,
            },
            context: { status: account.status, closedOn: account.closedOn },
          });
        }
      }
    }
  }
  return findings;
}

function findPersonalDetailMismatches(
  input: ReportCheckInput,
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const { reportPersonal, profilePersonal } = input;

  const reportName = reportPersonal.fullName ?? null;
  const profileName = profilePersonal.fullName ?? null;
  if (
    reportName !== null &&
    profileName !== null &&
    reportName.trim() !== '' &&
    profileName.trim() !== '' &&
    namesConflict(reportName, profileName)
  ) {
    findings.push({
      rule: 'RC-PERSONAL-001',
      kind: 'OBSERVED_INCONSISTENCY',
      category: 'PERSONAL_DETAILS',
      severity: 'LOW',
      message:
        'The name on the report and the name in your profile read as different names. Small wording differences are common, but a genuinely different name can mean the report lines belong to the wrong person. Please compare the two and correct whichever is wrong.',
      locator: { section: 'PERSONAL_DETAILS', field: 'fullName' },
      context: { reportFullName: reportName, profileFullName: profileName },
    });
  }

  const reportDob = reportPersonal.dateOfBirth ?? null;
  const profileDob = profilePersonal.dateOfBirth ?? null;
  if (reportDob !== null && profileDob !== null) {
    // ISO dates parse as UTC, so equal instants compare equal regardless of
    // timestamp spelling ('2024-01-05' vs '2024-01-05T00:00:00Z').
    if (parseIsoDate(reportDob).getTime() !== parseIsoDate(profileDob).getTime()) {
      findings.push({
        rule: 'RC-PERSONAL-002',
        kind: 'OBSERVED_INCONSISTENCY',
        category: 'PERSONAL_DETAILS',
        severity: 'HIGH',
        message:
          'The date of birth on the report does not match the one in your profile. A wrong date of birth can mix two people’s credit files — please compare the two against your downloaded report and correct whichever is wrong.',
        locator: { section: 'PERSONAL_DETAILS', field: 'dateOfBirth' },
        context: { reportDateOfBirth: reportDob, profileDateOfBirth: profileDob },
      });
    }
  }

  return findings;
}

/**
 * Run every report-check rule family over the supplied report data.
 *
 * Findings are ordered deterministically: duplicates (pair order follows the
 * input), DPD anomalies (payment order), status conflicts (account order),
 * personal-detail mismatches (name, then date of birth).
 */
export function reportCheck(
  input: ReportCheckInput,
  rules: EngineRules,
): ReportCheckResult {
  const duplicateFindings = findDuplicateAccounts(input.accounts);
  const dpdFindings = findDpdAnomalies(input.payments, rules);
  const statusFindings = findStatusConflicts(input.accounts, input.payments);
  const personalFindings = findPersonalDetailMismatches(input);
  const findings = [
    ...duplicateFindings,
    ...dpdFindings,
    ...statusFindings,
    ...personalFindings,
  ];

  const pairCount = (input.accounts.length * (input.accounts.length - 1)) / 2;
  const trace: TraceEntry[] = [
    {
      rule: 'RC-DUP-001',
      message: 'Checked every pair of entered accounts for same lender + type + equal reported limit.',
      inputs: { accountCount: input.accounts.length, pairsChecked: pairCount },
      formula: 'duplicate when normalized lender AND type match AND both reported limits exist and are equal',
      output: duplicateFindings.length,
    },
    {
      rule: 'RC-DPD-001',
      message: 'Checked each reported days-past-due value against the range its payment-status bucket covers.',
      inputs: { paymentCount: input.payments.length },
      formula: 'anomaly when daysLate falls outside the status bucket range (MISSED: no range to check)',
      output: dpdFindings.filter((finding) => finding.rule === 'RC-DPD-001').length,
    },
    {
      rule: 'RC-DPD-002',
      message: 'Checked each reported days-past-due value for being a whole number ≥ 0.',
      inputs: { paymentCount: input.payments.length },
      formula: 'anomaly when daysLate is negative or not an integer',
      output: dpdFindings.filter((finding) => finding.rule === 'RC-DPD-002').length,
    },
    {
      rule: 'RC-STAT-001',
      message: 'Checked each account for a closure date reported while the status is still ACTIVE.',
      inputs: { accountCount: input.accounts.length },
      formula: 'conflict when status = ACTIVE AND closedOn is present',
      output: statusFindings.filter((finding) => finding.rule === 'RC-STAT-001').length,
    },
    {
      rule: 'RC-STAT-002',
      message: 'Checked each non-active account for payments due after its closure date.',
      inputs: { accountCount: input.accounts.length, paymentCount: input.payments.length },
      formula: 'conflict when status ≠ ACTIVE AND closedOn is present AND a payment dueOn is after closedOn',
      output: statusFindings.filter((finding) => finding.rule === 'RC-STAT-002').length,
    },
    {
      rule: 'RC-PERSONAL-001',
      message: 'Compared the report name against the profile name (ignoring case, spacing, token order and shortened forms).',
      inputs: { reportNamePresent: reportNamePresent(input), profileNamePresent: profileNamePresent(input) },
      formula: 'mismatch when both names present AND neither is a variant of the other',
      output: personalFindings.filter((finding) => finding.rule === 'RC-PERSONAL-001').length,
    },
    {
      rule: 'RC-PERSONAL-002',
      message: 'Compared the report date of birth against the profile date of birth.',
      inputs: {
        reportDobPresent: reportDobPresent(input),
        profileDobPresent: profileDobPresent(input),
      },
      formula: 'mismatch when both dates present AND they differ as UTC instants',
      output: personalFindings.filter((finding) => finding.rule === 'RC-PERSONAL-002').length,
    },
  ];

  return { findings, trace, engineVersion: ENGINE_VERSION };
}

function reportNamePresent(input: ReportCheckInput): boolean {
  return (input.reportPersonal.fullName ?? '').trim() !== '';
}

function profileNamePresent(input: ReportCheckInput): boolean {
  return (input.profilePersonal.fullName ?? '').trim() !== '';
}

function reportDobPresent(input: ReportCheckInput): boolean {
  return input.reportPersonal.dateOfBirth !== null && input.reportPersonal.dateOfBirth !== undefined;
}

function profileDobPresent(input: ReportCheckInput): boolean {
  return input.profilePersonal.dateOfBirth !== null && input.profilePersonal.dateOfBirth !== undefined;
}
