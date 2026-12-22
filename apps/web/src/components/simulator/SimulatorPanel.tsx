'use client';

import { useId, useState } from 'react';
import { analyzeProfile, DEFAULT_RULES, utilization, simulateUtilization } from '@credora/engine';
import { rupeeStringToPaise, formatInr } from '@/lib/profile/format';
import {
  parseSerializedInput,
  type SerializedSimulatorInput,
  type SimulatorAccountLabel,
} from '@/lib/simulator/view';
import styles from '../dashboard/dashboard.module.css';
import sim from './simulator.module.css';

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
    <section className={styles.card} aria-labelledby={`simulator-heading-${panelId}`}>
      <h2 id={`simulator-heading-${panelId}`}>What-if utilization simulator</h2>
      <p className={styles.muted}>
        Try hypothetical card balances and see how Credora Profile Strength would move. Your saved
        balances are never changed — this is a scratch pad, and Reset brings back your real numbers.
      </p>

      {!hasRevolving ? (
        <p>
          You have no card or BNPL lines with a credit limit, so there is nothing to simulate —
          loans and EMIs do not carry utilization. Add a card on the accounts page and come back.
        </p>
      ) : (
        <>
          <ul className={sim.accountList}>
            {revolving.map((account) => {
              const realBalance = account.currentBalancePaise;
              return (
                <li key={account.id} className={sim.accountRow}>
                  <div>
                    <strong>{labelFor(account.id)}</strong>
                    <p className={styles.muted}>
                      Credit limit {formatInr(account.creditLimitPaise!)} · balance now{' '}
                      {realBalance === null ? 'not entered' : formatInr(realBalance)}
                    </p>
                  </div>
                  <div>
                    <label htmlFor={`${panelId}-${account.id}`}>Hypothetical balance (₹)</label>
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
                    />
                    {fieldErrors[account.id] ? (
                      <p id={`${panelId}-${account.id}-error`} role="alert" className={styles.muted}>
                        {fieldErrors[account.id]}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>

          <dl className={sim.results}>
            <div>
              <dt>Utilization now</dt>
              <dd>{`${percent(currentUtil.aggregateRatio)} (${currentUtil.band})`}</dd>
            </div>
            <div>
              <dt>Utilization in this scenario</dt>
              <dd>{`${percent(scenario.aggregateRatio)} (${scenario.band})`}</dd>
            </div>
            <div>
              <dt>Credora Profile Strength now</dt>
              <dd>{strengthText(currentAnalysis.strength)}</dd>
            </div>
            <div>
              <dt>Credora Profile Strength in this scenario</dt>
              <dd>{strengthText(scenario.strength)}</dd>
            </div>
            <div>
              <dt>If you made this change</dt>
              <dd>
                {untouched
                  ? 'Adjust a balance to see the movement.'
                  : currentAnalysis.strength === null || scenario.strength === null
                    ? 'No index movement shown — your profile has no Profile Strength yet.'
                    : deltaText(scenario.strengthDelta)}
              </dd>
            </div>
          </dl>

          {currentAnalysis.strength === null ? (
            <p className={styles.muted}>
              Your profile is new to credit, so there is no Profile Strength to move yet — Credora
              does not substitute a zero or invent a number.
            </p>
          ) : null}

          <button type="button" className={styles.ctaSecondary} onClick={reset} disabled={untouched}>
            Reset to my real balances
          </button>
        </>
      )}

      <p className={sim.disclaimer}>{scenario.disclaimer}</p>
      <p className={styles.muted}>
        Credora Profile Strength is a 0–100 measure from Credora&apos;s own rules — not a credit
        score, and never a prediction of what any bureau will report.
      </p>
    </section>
  );
}
