'use client';

import { useId, useState } from 'react';
import { analyzeProfile, DEFAULT_RULES, utilization, simulateUtilization } from '@credora/engine';
import { rupeeStringToPaise, formatInr } from '@/lib/profile/format';
import {
  parseSerializedInput,
  type SerializedSimulatorInput,
  type SimulatorAccountLabel,
} from '@/lib/simulator/view';

/**
 * The what-if utilization simulator. Runs the UNCHANGED P1 engine client-side
 * (it is pure TypeScript — no server round trip, no mutation anywhere), over
 * the current profile's serialized engine input. Real stored balances are
 * never written back: the scenario lives only in this component's draft state,
 * and "Reset" restores the original values.
 *
 * Money crossing the server → client boundary is base-10 paise strings, parsed
 * back to exact BigInt here; user input is rupees, converted with the same
 * exact rupeeStringToPaise convention used at every entry boundary.
 *
 * Batch 2 restyle: Tailwind utilities on the shared tokens; the engine calls,
 * the draft state, the validation behavior, and every number's provenance are
 * exactly as before — nothing here computes or invents a value.
 */

/** Non-negative rupee amount, same shape as the entry forms' rupeeAmountSchema. */
const RUPEE_PATTERN = /^[0-9]+(\.[0-9]{1,2})?$/;

interface SimulatorProps {
  input: SerializedSimulatorInput;
  accountLabels: SimulatorAccountLabel[];
}

function percent(ratio: number | null): string {
  return ratio === null ? '—' : `${(ratio * 100).toFixed(1)}%`;
}

function strengthText(strength: number | null): string {
  return strength === null ? 'No Profile Strength yet' : strength.toFixed(1);
}

function deltaText(delta: number | null): string {
  if (delta === null) return 'not available';
  const rounded = Math.round(delta * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} points on the 0–100 index`;
}

export function SimulatorPanel({ input, accountLabels }: SimulatorProps) {
  const panelId = useId();
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const engineInput = parseSerializedInput(input);
  const currentAnalysis = analyzeProfile(engineInput, DEFAULT_RULES);
  const currentUtil = utilization(engineInput.accounts, DEFAULT_RULES);

  // Only valid, non-negative rupee drafts become overrides; an invalid field
  // shows an inline error and is excluded — the numbers never mislead.
  const overrides: Record<string, bigint> = {};
  const fieldErrors: Record<string, string> = {};
  for (const [accountId, draft] of Object.entries(drafts)) {
    const trimmed = draft.trim();
    if (trimmed === '') continue;
    if (!RUPEE_PATTERN.test(trimmed)) {
      fieldErrors[accountId] = 'Enter a rupee amount like 2500 or 2500.50 — no minus sign.';
      continue;
    }
    overrides[accountId] = rupeeStringToPaise(trimmed);
  }

  const scenario = simulateUtilization(engineInput, { balanceOverridesPaise: overrides }, DEFAULT_RULES);

  // The engine filters to revolving accounts with a usable limit; here the
  // same filter drives which rows are adjustable, without dividing anywhere.
  const revolving = engineInput.accounts.filter(
    (account) =>
      (account.type === 'CREDIT_CARD' || account.type === 'BNPL') &&
      account.creditLimitPaise !== null &&
      account.creditLimitPaise > 0n,
  );
  const hasRevolving = revolving.length > 0;
  const labelFor = (accountId: string): string =>
    accountLabels.find((candidate) => candidate.id === accountId)?.label ?? accountId;

  function setDraft(accountId: string, value: string): void {
    setDrafts((previous) => ({ ...previous, [accountId]: value }));
  }

  function reset(): void {
    setDrafts({});
  }

  const untouched = Object.keys(overrides).length === 0;

  return (
    <section
      className="rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6"
      aria-labelledby={`simulator-heading-${panelId}`}
    >
      <h2 id={`simulator-heading-${panelId}`} className="mb-2 mt-0 text-2xl font-bold tracking-tight text-ink-900">
        What-if utilization simulator
      </h2>
      <p className="text-sm leading-relaxed text-ink-600">
        Try hypothetical card balances and see how Credora Profile Strength would move. Your saved
        balances are never changed — this is a scratch pad, and Reset brings back your real numbers.
      </p>

      {!hasRevolving ? (
        <p className="text-sm leading-relaxed text-ink-700">
          You have no card or BNPL lines with a credit limit, so there is nothing to simulate —
          loans and EMIs do not carry utilization. Add a card on the accounts page and come back.
        </p>
      ) : (
        <>
          <ul className="mb-0 mt-4 grid list-none gap-3 p-0 lg:grid-cols-2">
            {revolving.map((account) => {
              const realBalance = account.currentBalancePaise;
              return (
                <li
                  key={account.id}
                  className="rounded-control border border-surface-border bg-surface p-4"
                >
                  <p className="mb-0 font-semibold text-ink-900">{labelFor(account.id)}</p>
                  <p className="mb-2 mt-0.5 text-sm text-ink-600">
                    Credit limit {formatInr(account.creditLimitPaise!)} · balance now{' '}
                    {realBalance === null ? 'not entered' : formatInr(realBalance)}
                  </p>
                  <label
                    htmlFor={`${panelId}-${account.id}`}
                    className="mb-1 block text-sm font-semibold text-ink-700"
                  >
                    Hypothetical balance (₹)
                  </label>
                  <input
                    id={`${panelId}-${account.id}`}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={realBalance === null ? 'e.g. 2500' : undefined}
                    value={drafts[account.id] ?? ''}
                    aria-invalid={fieldErrors[account.id] ? true : undefined}
                    aria-describedby={fieldErrors[account.id] ? `${panelId}-${account.id}-error` : undefined}
                    onChange={(event) => setDraft(account.id, event.target.value)}
                    className="w-full max-w-52 rounded-control border border-surface-border bg-surface px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500 aria-invalid:border-[#c01c28]"
                  />
                  {fieldErrors[account.id] ? (
                    <p id={`${panelId}-${account.id}-error`} role="alert" className="mt-1.5 mb-0 text-xs text-[#c01c28]">
                      {fieldErrors[account.id]}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <dl className="my-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-control bg-surface-muted p-4">
              <dt className="text-xs font-semibold tracking-wide text-ink-600">Utilization now</dt>
              <dd className="m-0 mt-1 text-xl font-bold text-ink-900">
                {`${percent(currentUtil.aggregateRatio)} (${currentUtil.band})`}
              </dd>
            </div>
            <div className="rounded-control bg-brand-50 p-4">
              <dt className="text-xs font-semibold tracking-wide text-ink-600">
                Utilization in this scenario
              </dt>
              <dd className="m-0 mt-1 text-xl font-bold text-brand-700">
                {`${percent(scenario.aggregateRatio)} (${scenario.band})`}
              </dd>
            </div>
            <div className="rounded-control bg-surface-muted p-4">
              <dt className="text-xs font-semibold tracking-wide text-ink-600">
                Credora Profile Strength now
              </dt>
              <dd className="m-0 mt-1 text-xl font-bold text-ink-900">
                {strengthText(currentAnalysis.strength)}
              </dd>
            </div>
            <div className="rounded-control bg-brand-50 p-4">
              <dt className="text-xs font-semibold tracking-wide text-ink-600">
                Credora Profile Strength in this scenario
              </dt>
              <dd className="m-0 mt-1 text-xl font-bold text-brand-700">
                {strengthText(scenario.strength)}
              </dd>
            </div>
            <div className="rounded-control border border-surface-border bg-surface p-4 sm:col-span-2 lg:col-span-1">
              <dt className="text-xs font-semibold tracking-wide text-ink-600">
                If you made this change
              </dt>
              <dd className="m-0 mt-1 text-sm font-medium text-ink-900">
                {untouched
                  ? 'Adjust a balance to see the movement.'
                  : currentAnalysis.strength === null || scenario.strength === null
                    ? 'No index movement shown — your profile has no Profile Strength yet.'
                    : deltaText(scenario.strengthDelta)}
              </dd>
            </div>
          </dl>

          {currentAnalysis.strength === null ? (
            <p className="text-sm leading-relaxed text-ink-600">
              Your profile is new to credit, so there is no Profile Strength to move yet — Credora
              does not substitute a zero or invent a number.
            </p>
          ) : null}

          <button
            type="button"
            onClick={reset}
            disabled={untouched}
            className="mt-2 rounded-control border border-surface-border bg-surface px-4 py-2 text-sm font-semibold text-ink-700 shadow-card transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Reset to my real balances
          </button>
        </>
      )}

      <p className="mt-4 rounded-control border-l-4 border-[#b8860b] bg-[#fdf6e3] px-3.5 py-2.5 text-sm text-ink-700">
        {scenario.disclaimer}
      </p>
      <p className="text-sm leading-relaxed text-ink-600">
        Credora Profile Strength is a 0–100 measure from Credora&apos;s own rules — not a credit
        score, and never a prediction of what any bureau will report.
      </p>
    </section>
  );
}
