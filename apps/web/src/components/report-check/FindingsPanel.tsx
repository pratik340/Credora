import { formatInr } from '../../lib/profile/format';
import { TracePanel } from '../dashboard/TracePanel';
import type { StoredReportCheckRecord, StoredReportFinding } from '../../lib/report-check/types';

/**
 * Server-rendered findings from one stored report check. Every finding shows
 * its rule id and locator (TracePanel-style disclosure for the check trace),
 * and the copy never implies verification: these are potential inconsistencies
 * in the details the user entered, not confirmed bureau errors.
 *
 * Severity chip colors keep the module CSS's original severity language:
 * HIGH red, MEDIUM amber, LOW blue — with a neutral fallback for any severity
 * the rule set may add later.
 */

const SECTION_LABELS: Record<string, string> = {
  PERSONAL_DETAILS: 'Personal details',
  ACCOUNTS: 'Accounts',
  PAYMENTS: 'Payments',
  ENQUIRIES: 'Enquiries',
};

const FIELD_LABELS: Record<string, string> = {
  fullName: 'name',
  dateOfBirth: 'date of birth',
  status: 'status',
  closedOn: 'closure date',
  daysLate: 'days past due',
};

const SEVERITY_CHIP: Record<string, string> = {
  HIGH: 'text-[#b91c1c]',
  MEDIUM: 'text-[#b45309]',
  LOW: 'text-[#1d4ed8]',
};

/** Context values ending in Paise are money — formatted at the display edge only. */
function formatContextValue(key: string, value: string | number | boolean | null): string {
  if (value === null) return 'not reported';
  if (key.endsWith('Paise') && typeof value === 'string') {
    return formatInr(BigInt(value));
  }
  return String(value);
}

function Locator({ finding }: { finding: StoredReportFinding }) {
  const parts: string[] = [];
  const section = SECTION_LABELS[finding.locator.section] ?? finding.locator.section;
  if (finding.locator.accountId) parts.push(`${section} · ${finding.locator.accountId}`);
  else parts.push(section);
  if (finding.locator.relatedAccountIds) parts.push(`with ${finding.locator.relatedAccountIds.join(', ')}`);
  if (finding.locator.paymentDueOn) parts.push(`payment due ${finding.locator.paymentDueOn}`);
  if (finding.locator.field) {
    parts.push(FIELD_LABELS[finding.locator.field] ?? finding.locator.field);
  }
  return <span className="text-xs text-ink-500">{parts.join(' · ')}</span>;
}

function FindingItem({ finding }: { finding: StoredReportFinding }) {
  return (
    <li className="rounded-control border border-surface-border bg-surface p-4">
      <p className="m-0 flex flex-wrap items-center gap-2">
        <span
          className={`rounded-full border border-current px-2 py-px text-xs font-bold tracking-wide ${SEVERITY_CHIP[finding.severity] ?? 'text-ink-600'}`}
        >
          {finding.severity}
        </span>
        <code className="rounded bg-surface-muted px-1.5 py-0.5 text-xs text-ink-700">{finding.rule}</code>
        <Locator finding={finding} />
      </p>
      <p className="my-2 text-sm leading-relaxed text-ink-700">{finding.message}</p>
      <details className="mt-2">
        <summary className="cursor-pointer text-sm text-brand-600 marker:text-ink-400">
          What triggered this rule
        </summary>
        <dl className="m-0 mt-2 space-y-1">
          {Object.entries(finding.context).map(([key, value]) => (
            <div key={key} className="flex flex-wrap gap-x-4 text-sm">
              <dt className="min-w-48 font-semibold text-ink-700">{key}</dt>
              <dd className="m-0 break-words text-ink-700">{formatContextValue(key, value)}</dd>
            </div>
          ))}
        </dl>
      </details>
    </li>
  );
}

export function FindingsPanel({ check }: { check: StoredReportCheckRecord }) {
  const { findings, trace, engineVersion } = check.payload;
  const hasFindings = findings.length > 0;
  return (
    <section
      className="rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6"
      aria-labelledby="findings-heading"
    >
      <h2 id="findings-heading" className="mb-2 mt-0 text-lg font-semibold tracking-tight text-ink-900">
        Check results
      </h2>
      <p className="text-sm leading-relaxed text-ink-600">
        {hasFindings
          ? `${findings.length} potential inconsistenc${findings.length === 1 ? 'y' : 'ies'} found in the details as you entered them.`
          : 'No inconsistencies found in the details you entered.'}{' '}
        These are possible data-entry or report errors for you to confirm and correct — Credora has
        not contacted any credit bureau and cannot confirm whether your actual report contains an
        error.
      </p>
      {hasFindings ? (
        <ul className="my-4 grid list-none gap-3 p-0">
          {findings.map((finding, index) => (
            <FindingItem key={`${finding.rule}-${index}`} finding={finding} />
          ))}
        </ul>
      ) : null}
      <p className="text-sm leading-relaxed text-ink-600">
        Checked with rule set <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-xs">{engineVersion}</code> on{' '}
        {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
          check.checkedAt,
        )}
        .
      </p>
      <TracePanel entries={trace} label="What did the check look at?" />
    </section>
  );
}
