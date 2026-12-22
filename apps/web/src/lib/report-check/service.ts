import { DEFAULT_RULES, reportCheck } from '@credora/engine';
import type { ReportCheckInput, ReportCheckResult, ReportFinding } from '@credora/engine';

import { rupeeStringToPaise } from '../profile/format';
import type { ProfileRow } from '../profile/types';
import { sanitizeContext, sanitizeTrace } from './sanitize';
import type { ReportCheckStore } from './store';
import type { StoredReportCheckPayload, StoredReportFinding } from './types';
import type { ReportCheckFormInput } from '../../schemas/report-check';

/**
 * Report-check service — the business rules for the P4 report checker.
 *
 * Pure mapping and orchestration only: the checks themselves live in the
 * engine's reportCheck() and are never duplicated here. Every call re-derives
 * authorization from the authenticated userId (never from a client-supplied
 * id); the checker runs on the session's CURRENT profile, which the action
 * resolves and passes in. On a DEMO profile the findings land on a fresh
 * USER_ENTERED fork via the store's forkAndCreate — the sample profile is
 * never mutated, and the fork starts a fresh timeline (locked decision A4).
 *
 * Retention (locked decision A3): only the findings payload is persisted.
 */

export type ReportCheckErrorCode = 'NOT_FOUND' | 'FORBIDDEN';

export type ReportCheckServiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: ReportCheckErrorCode };

export interface RunReportCheckResult {
  profileId: string;
  forked: boolean;
  result: ReportCheckResult;
}

/** Rupee decimal string → BigInt paise; null stays null (missing report data). */
function paiseOrNull(rupees: string | null): bigint | null {
  return rupees === null ? null : rupeeStringToPaise(rupees);
}

/**
 * Pure adapter: validated form input → engine ReportCheckInput. Days-past-due
 * was deliberately NOT range-checked at the boundary — a value that
 * contradicts its status bucket is engine finding material (RC-DPD-001/002),
 * so it converts to a number here and lets the rules speak.
 */
export function toEngineReportInput(form: ReportCheckFormInput): ReportCheckInput {
  return {
    reportPersonal: {
      fullName: form.reportFullName,
      dateOfBirth: form.reportDateOfBirth,
    },
    profilePersonal: {
      fullName: form.profileFullName,
      dateOfBirth: form.profileDateOfBirth,
    },
    accounts: form.accounts.map((account) => ({
      id: account.id,
      type: account.type,
      status: account.status,
      lender: account.lender,
      creditLimitPaise: paiseOrNull(account.creditLimit),
      currentBalancePaise: paiseOrNull(account.currentBalance),
      openedOn: account.openedOn,
      closedOn: account.closedOn,
    })),
    payments: form.payments.map((payment) => ({
      accountId: payment.accountId,
      dueOn: payment.dueOn,
      status: payment.status,
      daysLate: payment.daysLate === null ? null : Number(payment.daysLate),
    })),
  };
}

/**
 * Field-by-field widen from the engine's finding to the persisted shape.
 * Context passes through the sanitizer first — raw report-entered values
 * (names, DOBs, lender names) never reach the persisted record (locked
 * decision A3); the in-memory `result` keeps them for the immediate response.
 */
export function toStoredFinding(finding: ReportFinding): StoredReportFinding {
  return {
    rule: finding.rule,
    kind: finding.kind,
    category: finding.category,
    severity: finding.severity,
    message: finding.message,
    locator: {
      section: finding.locator.section,
      accountId: finding.locator.accountId,
      relatedAccountIds: finding.locator.relatedAccountIds,
      paymentDueOn: finding.locator.paymentDueOn,
      field: finding.locator.field,
    },
    context: sanitizeContext(finding),
  };
}

/**
 * Exactly what is persisted for one check (locked decision A3): findings
 * with sanitized context, the sanitized trace, and the engine version. No
 * raw report details — the form input never reaches this function's output.
 */
export function toStoredPayload(result: ReportCheckResult): StoredReportCheckPayload {
  return {
    engineVersion: result.engineVersion,
    findings: result.findings.map(toStoredFinding),
    trace: sanitizeTrace(result.trace),
  };
}

export async function runReportCheck(
  store: ReportCheckStore,
  userId: string,
  profile: ProfileRow,
  form: ReportCheckFormInput,
  now: Date,
): Promise<ReportCheckServiceResult<RunReportCheckResult>> {
  if (profile.userId !== userId) return { ok: false, code: 'FORBIDDEN' };

  const engineInput = toEngineReportInput(form);
  const result = reportCheck(engineInput, DEFAULT_RULES);
  const payload = toStoredPayload(result);

  if (profile.source === 'DEMO') {
    const { forkId } = await store.forkAndCreate(profile.id, payload, now);
    return { ok: true, value: { profileId: forkId, forked: true, result } };
  }

  await store.create(profile.id, payload, now);
  return { ok: true, value: { profileId: profile.id, forked: false, result } };
}
