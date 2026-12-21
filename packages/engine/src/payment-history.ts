/**
 * Payment history factor (blueprint rev 3, §2).
 *
 * Each payment maps to a DPD-bucket severity s(p) (0 on-time → 4 missed).
 * Over a trailing 24-month window of due dates:
 *   v(p) = 1 − s(p)/4                       (payment score)
 *   r(p) = max(0.4, 0.9^floor(monthsSinceDue(p)))  (recency weight)
 *   PH  = Σ v(p)·r(p) / Σ r(p)
 *
 * Special rules:
 *  - A WRITTEN_OFF or SETTLED account contributes ONE synthetic event with
 *    s = 4 (v = 0) at its status-change date; it stays in-window by date.
 *  - Zero payments in the window ⇒ the factor is EXCLUDED (weight
 *    renormalized), never scored 0 or 1.
 */
import { monthsBetween } from './dates.js';
import type { EngineRules } from './rules.js';
import type { AccountInput, PaymentInput, TraceEntry } from './types.js';

export interface PaymentHistoryResult {
  /** 0..1, or null when the factor is excluded (no payments in the window). */
  score: number | null;
  /** Count of events (real + synthetic) inside the window. */
  eventsInWindow: number;
  excludedReason: string | null;
  trace: TraceEntry[];
}

interface ScoredEvent {
  /** Payment's account, for traceability. */
  accountId: string | null;
  dueOn: string;
  severity: number;
  value: number;
  recency: number;
  synthetic: boolean;
}

function buildEvents(
  accounts: readonly AccountInput[],
  payments: readonly PaymentInput[],
  asOf: string,
  rules: EngineRules,
  trace: TraceEntry[],
): ScoredEvent[] {
  const events: ScoredEvent[] = [];

  for (const payment of payments) {
    const severity = rules.paymentSeverity[payment.status];
    const monthsSince = monthsBetween(payment.dueOn, asOf);
    const recency = Math.max(
      rules.recencyFloor,
      Math.pow(rules.recencyDecayPerMonth, Math.floor(monthsSince)),
    );
    events.push({
      accountId: payment.accountId,
      dueOn: payment.dueOn,
      severity,
      value: 1 - severity / 4,
      recency,
      synthetic: false,
    });
  }

  // Written-off / settled accounts: one synthetic max-severity event at the
  // status-change date. It stays in-window by date like any other event.
  for (const account of accounts) {
    if (account.status !== 'WRITTEN_OFF' && account.status !== 'SETTLED') continue;
    if (!account.statusChangeOn) {
      trace.push({
        rule: 'DQ-PH-001',
        message: `Account ${account.id} is ${account.status} but has no status-change date; the synthetic event cannot be dated and is excluded from the window.`,
        inputs: { accountId: account.id, status: account.status },
        output: null,
      });
      continue;
    }
    events.push({
      accountId: account.id,
      dueOn: account.statusChangeOn,
      severity: 4,
      value: 0,
      recency: Math.max(
        rules.recencyFloor,
        Math.pow(rules.recencyDecayPerMonth, Math.floor(monthsBetween(account.statusChangeOn, asOf))),
      ),
      synthetic: true,
    });
  }

  return events;
}

export function paymentHistory(
  accounts: readonly AccountInput[],
  payments: readonly PaymentInput[],
  asOf: string,
  rules: EngineRules,
): PaymentHistoryResult {
  const trace: TraceEntry[] = [];
  const allEvents = buildEvents(accounts, payments, asOf, rules, trace);

  // Trailing window on due dates, relative to asOf.
  const inWindow = allEvents.filter((event) => {
    const monthsSince = monthsBetween(event.dueOn, asOf);
    return monthsSince >= 0 && monthsSince <= rules.paymentWindowMonths;
  });

  if (inWindow.length === 0) {
    trace.push({
      rule: 'PH-EXCLUDED',
      message: 'No payments (and no written-off/settled events) fall inside the trailing window; the factor is excluded and its weight renormalized.',
      inputs: { windowMonths: rules.paymentWindowMonths, asOf },
      formula: 'PH = excluded when window event count = 0',
      output: null,
    });
    return { score: null, eventsInWindow: 0, excludedReason: 'NO_PAYMENTS_IN_WINDOW', trace };
  }

  const weightSum = inWindow.reduce((sum, event) => sum + event.recency, 0);
  const weightedValueSum = inWindow.reduce((sum, event) => sum + event.value * event.recency, 0);
  const score = weightedValueSum / weightSum;

  trace.push({
    rule: 'PH-001',
    message: 'Payment history: DPD-severity score over the trailing window, weighted by recency.',
    inputs: {
      asOf,
      windowMonths: rules.paymentWindowMonths,
      eventsInWindow: inWindow.length,
      syntheticEvents: inWindow.filter((event) => event.synthetic).length,
      weightSum: Number(weightSum.toFixed(6)),
      weightedValueSum: Number(weightedValueSum.toFixed(6)),
    },
    formula: 'PH = Σ v(p)·r(p) / Σ r(p), v = 1 − s/4, r = max(0.4, 0.9^floor(monthsSinceDue))',
    output: Number(score.toFixed(6)),
  });

  return { score, eventsInWindow: inWindow.length, excludedReason: null, trace };
}
