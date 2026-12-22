import { formatInr } from '../../lib/profile/format';
import { TracePanel } from '../dashboard/TracePanel';
import type { StoredReportCheckRecord, StoredReportFinding } from '../../lib/report-check/types';
import styles from './report-check.module.css';

/**
 * Server-rendered findings from one stored report check. Every finding shows
 * its rule id and locator (TracePanel-style disclosure for the check trace),
 * and the copy never implies verification: these are potential inconsistencies
 * in the details the user entered, not confirmed bureau errors.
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
  return <span className={styles.locator}>{parts.join(' · ')}</span>;
}

function FindingItem({ finding }: { finding: StoredReportFinding }) {
  return (
    <li className={styles.finding}>
      <p className={styles.findingHead}>
        <span className={`${styles.severity} ${styles[`severity-${finding.severity}`]}`}>
          {finding.severity}
        </span>
        <code className={styles.rule}>{finding.rule}</code>
        <Locator finding={finding} />
      </p>
      <p>{finding.message}</p>
      <details className={styles.context}>
        <summary>What triggered this rule</summary>
        <dl className={styles.contextList}>
          {Object.entries(finding.context).map(([key, value]) => (
            <div key={key} className={styles.contextRow}>
              <dt>{key}</dt>
              <dd>{formatContextValue(key, value)}</dd>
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
    <section className={styles.card} aria-labelledby="findings-heading">
      <h2 id="findings-heading">Check results</h2>
      <p className={styles.muted}>
        {hasFindings
          ? `${findings.length} potential inconsistenc${findings.length === 1 ? 'y' : 'ies'} found in the details as you entered them.`
          : 'No inconsistencies found in the details you entered.'}{' '}
        These are possible data-entry or report errors for you to confirm and correct — Credora has
        not contacted any credit bureau and cannot confirm whether your actual report contains an
        error.
      </p>
      {hasFindings ? (
        <ul className={styles.findingList}>
          {findings.map((finding, index) => (
            <FindingItem key={`${finding.rule}-${index}`} finding={finding} />
          ))}
        </ul>
      ) : null}
      <p className={styles.muted}>
        Checked with rule set <code>{engineVersion}</code> on{' '}
        {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
          check.checkedAt,
        )}
        .
      </p>
      <TracePanel entries={trace} label="What did the check look at?" />
    </section>
  );
}
