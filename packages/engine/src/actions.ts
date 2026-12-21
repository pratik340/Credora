/**
 * Action-plan rules (blueprint rev 3, §6).
 *
 * Priority order: any overdue payment ⇒ PAY_OVERDUE first (priority 1,
 * always). High utilization ⇒ REDUCE_UTILIZATION with the exact pay-down
 * amount in ₹ that reaches the 30% band — paying down balances, never
 * closing cards. Enquiry burst (n ≥ 3) ⇒ AVOID_NEW_CREDIT: space out new
 * applications. The engine NEVER advises closing existing accounts —
 * closing an old card shortens credit age and shrinks total limit.
 *
 * Every item carries plain-language rationale and impact wording
 ("this is the highest-leverage factor on your profile"), never a promised
 * score delta.
 */
import type { EngineRules } from './rules.js';
import { safeRatio } from './safe-ratio.js';
import type { AccountInput, PaymentInput, TraceEntry } from './types.js';

export type ActionKind =
  | 'REDUCE_UTILIZATION'
  | 'PAY_OVERDUE'
  | 'PAY_EMI_ON_TIME'
  | 'AVOID_NEW_CREDIT'
  | 'DIVERSIFY_CREDIT_MIX'
  | 'CHECK_REPORT_ERRORS';

export interface ActionItem {
  kind: ActionKind;
  /** Engine-computed ordering; 1 = do first. */
  priority: number;
  /** Leverage wording — NEVER a promised score delta. */
  expectedImpact: string;
  /** The deterministic rule, in plain language. */
  rationale: string;
  /** Exact BigInt paise pay-down amount when kind = REDUCE_UTILIZATION. */
  payDownPaise?: bigint;
}

export interface ActionPlanResult {
  items: ActionItem[];
  trace: TraceEntry[];
}

export function actionPlan(
  accounts: readonly AccountInput[],
  payments: readonly PaymentInput[],
  enquiryBurst: boolean,
  asOf: string,
  rules: EngineRules,
): ActionPlanResult {
  const trace: TraceEntry[] = [];
  const items: ActionItem[] = [];
  let priority = 0;

  // 1. A currently overdue obligation ⇒ PAY_OVERDUE first, always.
  //
  // Contract (review fix): a non-ON_TIME payment is a HISTORICAL event when a
  // later payment on the same account is ON_TIME — the obligation was cured
  // and payment-history severity scoring already reflects it. An account is
  // CURRENTLY overdue only when its most recent payment (by due date) is not
  // ON_TIME. Deterministic, explainable, and independent of input order.
  const latestPaymentByAccount = new Map<string, PaymentInput>();
  for (const payment of payments) {
    const latest = latestPaymentByAccount.get(payment.accountId);
    if (!latest || payment.dueOn > latest.dueOn) {
      latestPaymentByAccount.set(payment.accountId, payment);
    }
  }
  const overdueAccountIds = [...latestPaymentByAccount.values()]
    .filter((payment) => payment.status !== 'ON_TIME')
    .map((payment) => payment.accountId)
    .sort();
  const hasOverdue = overdueAccountIds.length > 0;
  if (hasOverdue) {
    priority += 1;
    items.push({
      kind: 'PAY_OVERDUE',
      priority,
      expectedImpact: 'Clearing overdue payments is the highest-leverage step on your profile right now.',
      rationale: `Your most recent due payment on ${overdueAccountIds.length === 1 ? '1 account is' : overdueAccountIds.length + ' accounts are'} not marked on time. Bringing every account current is always the first action.`,
    });
    trace.push({
      rule: 'ACT-001',
      message: 'PAY_OVERDUE fires when the most recent due payment on an account (by due date) is not ON_TIME; earlier late events cured by a later on-time payment are historical and do not fire.',
      inputs: { currentlyOverdueAccountIds: overdueAccountIds.join(','), asOf },
      formula: 'for any account: latest payment by dueOn ≠ ON_TIME ⇒ PAY_OVERDUE at priority 1',
      output: true,
    });
  }

  // 2. High utilization ⇒ REDUCE_UTILIZATION with the exact pay-down to 30%.
  const revolving = accounts.filter(
    (account) =>
      (account.type === 'CREDIT_CARD' || account.type === 'BNPL') &&
      account.creditLimitPaise !== null &&
      account.creditLimitPaise > 0n &&
      account.currentBalancePaise !== null,
  );
  const totalLimit = revolving.reduce((sum, account) => sum + account.creditLimitPaise!, 0n);
  const totalBalance = revolving.reduce((sum, account) => sum + account.currentBalancePaise!, 0n);
  const aggregateRatio = safeRatio(totalBalance, totalLimit);
  const target = rules.utilizationBands.lowMax;
  if (aggregateRatio !== null && aggregateRatio > target) {
    // Exact BigInt math: balance_to_reach_target = ceil(target × limit).
    // ceil(target·limit) in paise = (target_num·limit + 99) / 100 with
    // target_num = 30 — integer math, no floats.
    const targetBalance = ((BigInt(Math.round(target * 100)) * totalLimit + 99n) / 100n);
    const payDown = totalBalance > targetBalance ? totalBalance - targetBalance : 0n;
    if (payDown > 0n) {
      priority += 1;
      items.push({
        kind: 'REDUCE_UTILIZATION',
        priority,
        expectedImpact: 'Lowering utilization is one of the highest-leverage changes you can make to your profile.',
        rationale: `Your revolving balances are above the ${Math.round(target * 100)}% level. Paying down about ₹${(payDown / 100n).toString()} brings you to that band — pay down balances, do not close cards (closing old cards shortens your credit age and shrinks your total limit).`,
        payDownPaise: payDown,
      });
      trace.push({
        rule: 'ACT-002',
        message: 'REDUCE_UTILIZATION fires when aggregate utilization exceeds the LOW-band edge; the pay-down amount reaches exactly that edge.',
        inputs: {
          totalBalancePaise: totalBalance.toString(),
          totalLimitPaise: totalLimit.toString(),
          aggregateRatio,
          targetRatio: target,
        },
        formula: 'payDown = balance − ceil(target × limit), BigInt paise',
        output: payDown.toString(),
      });
    }
  }

  // 3. Enquiry burst ⇒ AVOID_NEW_CREDIT: space out applications.
  if (enquiryBurst) {
    priority += 1;
    items.push({
      kind: 'AVOID_NEW_CREDIT',
      priority,
      expectedImpact: 'Spacing out applications removes an avoidable drag on your profile over the next few months.',
      rationale:
        'You have several recent hard enquiries. Space out new applications for the next few months. Do not close existing accounts — closing an old card shortens your credit age and can raise your utilization.',
    });
    trace.push({
      rule: 'ACT-003',
      message: 'AVOID_NEW_CREDIT fires on an enquiry burst (grouped count ≥ threshold).',
      inputs: { asOf },
      formula: 'groupedEnquiries ≥ burstThreshold ⇒ AVOID_NEW_CREDIT',
      output: true,
    });
  }

  if (items.length === 0) {
    trace.push({
      rule: 'ACT-000',
      message: 'No action items: no overdue payments, utilization within band, no enquiry burst.',
      inputs: { asOf },
      output: 0,
    });
  }

  return { items, trace };
}
