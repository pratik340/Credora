import type { FactorKey, ProfileAnalysis, TraceEntry } from '@credora/engine';
import { bureauScoreBand, scoreBandTrace, SCORE_BAND_TRACE_RULE } from '@/lib/profile/format';
import type { ProfileSource, ScoreBand } from '@/lib/profile/types';
import type { ActionPlanSectionProps } from '@/lib/plan/view';
import { ActionPlanCard } from './ActionPlanCard';
import { DemoBanner } from './DemoBanner';
import { TracePanel } from './TracePanel';
import { SupportContact } from '@/components/legal/SupportContact';

/**
 * The whole dashboard, server-rendered, as a presentational component over a
 * discriminated union — the four required states are type-enforced:
 * no data, error, and ready (which itself covers scored, no-score/new-to-credit,
 * and thin-file via the profile fields). The page under (app)/dashboard maps
 * session + store + engine into these props.
 *
 * Styling: Tailwind utilities built on the globals.css design tokens. The
 * copy, the four states, and the card structure are unchanged from the
 * original module-CSS version (copy-lint enforces the copy; the state tests
 * enforce the semantics). TracePanel/ActionPlanCard/DemoBanner keep their
 * CSS-module styling for the gradual migration.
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

const CARD_CLASSES =
  'rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6';
const HEADING_CLASSES = 'mb-2 text-lg font-semibold tracking-tight text-ink-900';
const MUTED_CLASSES = 'text-sm leading-relaxed text-ink-600';
const CTA_CLASSES =
  'mt-2 inline-block rounded-control bg-brand-500 px-4 py-2 font-semibold text-surface transition-colors hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500';

function NoProfileState() {
  return (
    <section className={`${CARD_CLASSES} max-w-2xl`} aria-labelledby="no-profile-heading">
      <h2 id="no-profile-heading" className={HEADING_CLASSES}>
        Welcome to Credora
      </h2>
      <p className={MUTED_CLASSES}>There is no credit profile here yet.</p>
      <p className={`mt-2 ${MUTED_CLASSES}`}>
        Add a few details about your credit lines, payments, and enquiries — everything you type
        stays yours, and every number Credora shows you will link back to the rule that produced it.
      </p>
      <a className={CTA_CLASSES} href="/profile/new">
        Create your profile
      </a>
    </section>
  );
}

function ErrorState() {
  return (
    <section className={`${CARD_CLASSES} max-w-2xl`} aria-labelledby="error-heading" role="alert">
      <h2 id="error-heading" className={HEADING_CLASSES}>
        We could not load your dashboard
      </h2>
      <p className={MUTED_CLASSES}>Something went wrong on our side while preparing your analysis.</p>
      <p>
        <a className={CTA_CLASSES} href="/dashboard">
          Try again
        </a>
      </p>
      <p className={`mt-3 ${MUTED_CLASSES}`}>
        If this keeps happening, please{' '}
        <SupportContact className="text-brand-700 underline-offset-2 hover:underline" />.
      </p>
    </section>
  );
}

function ScoreCard({ score, band }: { score: number; band: ScoreBand | null }) {
  const derivedBand = band ?? bureauScoreBand(score);
  return (
    <section className={CARD_CLASSES} aria-labelledby="score-heading">
      <h2 id="score-heading" className={HEADING_CLASSES}>
        Your credit score
      </h2>
      <p className="my-1 text-5xl font-bold leading-none tracking-tight text-ink-900">{score}</p>
      <p className="mb-2 mt-2 inline-block rounded-full bg-brand-50 px-3 py-0.5 text-xs font-semibold tracking-widest text-brand-700">
        {derivedBand}
      </p>
      <p className={MUTED_CLASSES}>
        On the 300–900 scale, entered by you from your credit report. Credora does not fetch or
        update this number.
      </p>
      <TracePanel entries={[{ rule: SCORE_BAND_TRACE_RULE, message: scoreBandTrace(score, derivedBand) }]} />
    </section>
  );
}

function NoScoreCard({ isThinFile, analysis }: { isThinFile: boolean; analysis: ProfileAnalysis }) {
  return (
    <section className={CARD_CLASSES} aria-labelledby="no-score-heading">
      <h2 id="no-score-heading" className={HEADING_CLASSES}>
        No credit score yet
      </h2>
      {isThinFile ? (
        <p className={MUTED_CLASSES}>
          Your credit history is under six months old, so there is no score to show — and Credora
          never invents one.
        </p>
      ) : (
        <p className={MUTED_CLASSES}>
          You have not entered a credit score. Credora shows only numbers you or its rules produce.
        </p>
      )}
      <h3 className="mb-2 mt-4 font-semibold text-ink-900">What helps a new credit profile</h3>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-700">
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
    <section className={CARD_CLASSES} aria-labelledby="strength-heading">
      <h2 id="strength-heading" className={HEADING_CLASSES}>
        Credora Profile Strength
      </h2>
      <p className="my-1 text-5xl font-bold leading-none tracking-tight text-ink-900">
        {analysis.strength.toFixed(1)}
      </p>
      <p className="mb-2 mt-2 inline-block rounded-full bg-brand-50 px-3 py-0.5 text-xs font-semibold tracking-widest text-brand-700">
        {analysis.band}
      </p>
      <p className={MUTED_CLASSES}>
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
    <section className={CARD_CLASSES} aria-labelledby="factors-heading">
      <h2 id="factors-heading" className={HEADING_CLASSES}>
        What drives your Profile Strength
      </h2>
      <ul className="m-0 list-none p-0">
        {analysis.factors.map((factor, index) => (
          <li
            key={factor.key}
            className={`py-4 ${index === 0 ? '' : 'border-t border-surface-border/70'}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="flex flex-wrap items-center">
                <strong className="font-semibold text-ink-900">{FACTOR_LABELS[factor.key]}</strong>
                {factor.excluded ? (
                  <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
                    not scored — {factor.excluded}
                  </span>
                ) : null}
              </div>
              <div className="font-semibold text-ink-900">
                {factor.score === null ? '—' : `${Math.round(factor.score * 100)} / 100`}
                <span className="ml-3 text-xs font-normal text-ink-500">
                  weight {Math.round(factor.weight * 100)}%
                </span>
              </div>
            </div>
            <p className={`mt-1 ${MUTED_CLASSES}`}>{factor.evidence}</p>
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
    <section className={CARD_CLASSES} aria-labelledby="dq-heading">
      <h2 id="dq-heading" className={HEADING_CLASSES}>
        Data quality notes
      </h2>
      <p className={MUTED_CLASSES}>Fix these and your analysis becomes more accurate.</p>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-700">
        {findings.map((finding, index) => (
          <li key={index}>
            <span className="mr-1 rounded bg-surface-muted px-1 py-0.5 font-mono text-xs text-ink-600">
              {finding.rule}
            </span>
            {finding.message}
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
    <div className="space-y-4">
      {source === 'DEMO' ? <DemoBanner /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {score !== null ? <ScoreCard score={score} band={scoreBand} /> : <NoScoreCard isThinFile={isThinFile} analysis={analysis} />}
        {analysis.available ? <StrengthCard analysis={analysis} /> : null}
      </div>
      <FactorList analysis={analysis} />
      <ActionPlanCard view={plan} />
      <DataQualityNotes findings={analysis.dqFindings} />
    </div>
  );
}
