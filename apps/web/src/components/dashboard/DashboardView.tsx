import type { FactorKey, ProfileAnalysis, TraceEntry } from '@credora/engine';
import { bureauScoreBand, scoreBandTrace, SCORE_BAND_TRACE_RULE } from '@/lib/profile/format';
import type { ProfileSource, ScoreBand } from '@/lib/profile/types';
import type { ActionPlanSectionProps } from '@/lib/plan/view';
import { ActionPlanCard } from './ActionPlanCard';
import { DemoBanner } from './DemoBanner';
import { TracePanel } from './TracePanel';
import { SupportContact } from '@/components/legal/SupportContact';
import styles from './dashboard.module.css';

/**
 * The whole dashboard, server-rendered, as a presentational component over a
 * discriminated union — the four required states are type-enforced:
 * no data, error, and ready (which itself covers scored, no-score/new-to-credit,
 * and thin-file via the profile fields). The page under (app)/dashboard maps
 * session + store + engine into these props.
 */

export type DashboardViewProps =
  | { kind: 'no-profile' }
  | { kind: 'error' }
  | {
      kind: 'ready';
      source: ProfileSource;
      /** User-entered bureau score, 300–900, or null = no score yet. */
      score: number | null;
      scoreBand: ScoreBand | null;
      isThinFile: boolean;
      analysis: ProfileAnalysis;
      /** The profile's latest plan (any status), mapped for the card. */
      plan: ActionPlanSectionProps;
    };

const FACTOR_LABELS: Record<FactorKey, string> = {
  PAYMENT_HISTORY: 'Payment history',
  UTILIZATION: 'Credit utilization',
  MIX_AGE: 'Credit mix & age',
  ENQUIRIES: 'Recent hard enquiries',
};

/** Trace rule prefixes each factor contributes — used to attribute trace entries per factor. */
const FACTOR_TRACE_PREFIXES: Record<FactorKey, readonly string[]> = {
  PAYMENT_HISTORY: ['PH-', 'DQ-PH-'],
  UTILIZATION: ['UTIL-', 'DQ-UTIL-'],
  MIX_AGE: ['MA-', 'DQ-MA-'],
  ENQUIRIES: ['EQ-'],
};

function traceForFactor(trace: readonly TraceEntry[], key: FactorKey): TraceEntry[] {
  return trace.filter((entry) => FACTOR_TRACE_PREFIXES[key].some((prefix) => entry.rule.startsWith(prefix)));
}

function NoProfileState() {
  return (
    <section className={styles.card} aria-labelledby="no-profile-heading">
      <h2 id="no-profile-heading">Welcome to Credora</h2>
      <p>There is no credit profile here yet.</p>
      <p>
        Add a few details about your credit lines, payments, and enquiries — everything you type
        stays yours, and every number Credora shows you will link back to the rule that produced it.
      </p>
      <a className={styles.cta} href="/profile/new">
        Create your profile
      </a>
    </section>
  );
}

function ErrorState() {
  return (
    <section className={styles.card} aria-labelledby="error-heading" role="alert">
      <h2 id="error-heading">We could not load your dashboard</h2>
      <p>Something went wrong on our side while preparing your analysis.</p>
      <p>
        <a className={styles.cta} href="/dashboard">
          Try again
        </a>
      </p>
      <p className={styles.muted}>
        If this keeps happening, please <SupportContact className={styles.supportLink} />.
      </p>
    </section>
  );
}

function ScoreCard({ score, band }: { score: number; band: ScoreBand | null }) {
  const derivedBand = band ?? bureauScoreBand(score);
  return (
    <section className={styles.card} aria-labelledby="score-heading">
      <h2 id="score-heading">Your credit score</h2>
      <p className={styles.bigNumber}>{score}</p>
      <p className={styles.bandChip}>{derivedBand}</p>
      <p className={styles.muted}>
        On the 300–900 scale, entered by you from your credit report. Credora does not fetch or
        update this number.
      </p>
      <TracePanel entries={[{ rule: SCORE_BAND_TRACE_RULE, message: scoreBandTrace(score, derivedBand) }]} />
    </section>
  );
}

function NoScoreCard({ isThinFile, analysis }: { isThinFile: boolean; analysis: ProfileAnalysis }) {
  return (
    <section className={styles.card} aria-labelledby="no-score-heading">
      <h2 id="no-score-heading">No credit score yet</h2>
      {isThinFile ? (
        <p>
          Your credit history is under six months old, so there is no score to show — and Credora
          never invents one.
        </p>
      ) : (
        <p>You have not entered a credit score. Credora shows only numbers you or its rules produce.</p>
      )}
      <h3>What helps a new credit profile</h3>
      <ul>
        <li>Keep every EMI and card payment on time — history builds from the first month.</li>
        <li>Use a small share of any card limit you have; low utilization reads as low risk.</li>
        <li>Avoid applying for several credit lines close together.</li>
        <li>Once your history crosses six months, this page will show your Profile Strength.</li>
      </ul>
      <TracePanel entries={analysis.trace} label="Why is there no Profile Strength?" />
    </section>
  );
}

function StrengthCard({ analysis }: { analysis: ProfileAnalysis }) {
  if (!analysis.available || analysis.strength === null) return null;
  return (
    <section className={styles.card} aria-labelledby="strength-heading">
      <h2 id="strength-heading">Credora Profile Strength</h2>
      <p className={styles.bigNumber}>{analysis.strength.toFixed(1)}</p>
      <p className={styles.bandChip}>{analysis.band}</p>
      <p className={styles.muted}>
        A 0–100 measure from Credora&apos;s own transparent rules. It is not a credit score, not on
        the 300–900 scale, and does not predict what any bureau will report.
      </p>
      <TracePanel
        entries={analysis.trace.filter((entry) => entry.rule.startsWith('PS-'))}
        label="Why am I seeing this number?"
      />
    </section>
  );
}

function FactorList({ analysis }: { analysis: ProfileAnalysis }) {
  return (
    <section className={styles.card} aria-labelledby="factors-heading">
      <h2 id="factors-heading">What drives your Profile Strength</h2>
      <ul className={styles.factorList}>
        {analysis.factors.map((factor) => (
          <li key={factor.key} className={styles.factorRow}>
            <div>
              <strong>{FACTOR_LABELS[factor.key]}</strong>
              {factor.excluded ? <span className={styles.excludedChip}>not scored — {factor.excluded}</span> : null}
            </div>
            <div className={styles.factorScore}>
              {factor.score === null ? '—' : `${Math.round(factor.score * 100)} / 100`}
              <span className={styles.weight}>weight {Math.round(factor.weight * 100)}%</span>
            </div>
            <p className={styles.muted}>{factor.evidence}</p>
            <TracePanel entries={traceForFactor(analysis.trace, factor.key)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function DataQualityNotes({ findings }: { findings: readonly TraceEntry[] }) {
  if (findings.length === 0) return null;
  return (
    <section className={styles.card} aria-labelledby="dq-heading">
      <h2 id="dq-heading">Data quality notes</h2>
      <p className={styles.muted}>Fix these and your analysis becomes more accurate.</p>
      <ul>
        {findings.map((finding, index) => (
          <li key={index}>
            <span className={styles.traceRule}>{finding.rule}</span> {finding.message}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DashboardView(props: DashboardViewProps) {
  if (props.kind === 'no-profile') {
    return <NoProfileState />;
  }
  if (props.kind === 'error') {
    return <ErrorState />;
  }
  const { source, score, scoreBand, isThinFile, analysis, plan } = props;
  return (
    <div>
      {source === 'DEMO' ? <DemoBanner /> : null}
      <div className={styles.grid}>
        {score !== null ? <ScoreCard score={score} band={scoreBand} /> : <NoScoreCard isThinFile={isThinFile} analysis={analysis} />}
        {analysis.available ? <StrengthCard analysis={analysis} /> : null}
      </div>
      <FactorList analysis={analysis} />
      <ActionPlanCard view={plan} />
      <DataQualityNotes findings={analysis.dqFindings} />
    </div>
  );
}
