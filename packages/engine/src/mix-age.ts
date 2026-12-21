/**
 * Credit mix & age factor (blueprint rev 3, §4).
 *
 *   ageScore = min(1, monthsSince(oldestActiveOrClosedAccount.openedOn) / 60)
 *   mixScore = min(1, distinctPresentKinds / 3)
 *     where kind ∈ { revolving (card/BNPL), installment (any EMI loan), other credit }
 *   MA = 0.6·ageScore + 0.4·mixScore
 *
 * "Oldest" reads every dated ACTIVE or CLOSED account's openedOn — a closed
 * card still lengthens credit age (the blueprint's own enquiry guidance
 * explains why closing old lines hurts). WRITTEN_OFF/SETTLED lines are
 * excluded from age because their closure is a negative event, not tenure
 * credit (they are already penalized via payment history's synthetic event).
 * Accounts with no openedOn are excluded from age and surfaced as a
 * data-quality finding.
 */
import { monthsBetween } from './dates.js';
import type { EngineRules } from './rules.js';
import type { AccountInput, AccountType, TraceEntry } from './types.js';

export type CreditKind = 'REVOLVING' | 'INSTALLMENT' | 'OTHER';

export interface MixAgeResult {
  /** 0..1, or null when the factor is excluded (no dated accounts at all). */
  score: number | null;
  ageScore: number | null;
  mixScore: number | null;
  oldestAccountMonths: number | null;
  excludedReason: string | null;
  trace: TraceEntry[];
}

const REVOLVING_TYPES: ReadonlySet<AccountType> = new Set(['CREDIT_CARD', 'BNPL']);
const INSTALLMENT_TYPES: ReadonlySet<AccountType> = new Set([
  'PERSONAL_LOAN',
  'HOME_LOAN',
  'AUTO_LOAN',
  'CONSUMER_EMI',
]);

export function creditKindOf(type: AccountType): CreditKind {
  if (REVOLVING_TYPES.has(type)) return 'REVOLVING';
  if (INSTALLMENT_TYPES.has(type)) return 'INSTALLMENT';
  return 'OTHER';
}

export function mixAge(
  accounts: readonly AccountInput[],
  asOf: string,
  rules: EngineRules,
): MixAgeResult {
  const trace: TraceEntry[] = [];

  // Mix: distinct kinds among accounts present on the profile.
  const kinds = new Set<CreditKind>();
  for (const account of accounts) kinds.add(creditKindOf(account.type));
  const mixScore = Math.min(1, kinds.size / rules.mixKindsForFullScore);

  // Age: oldest dated account. The blueprint's formula reads
  // "oldestActiveOrClosedAccount" — written-off/settled lines are excluded
  // from age because their closure is a negative event, not tenure credit.
  let oldestMonths: number | null = null;
  let oldestAccountId: string | null = null;
  let undatedCount = 0;
  for (const account of accounts) {
    if (account.status === 'WRITTEN_OFF' || account.status === 'SETTLED') continue;
    if (!account.openedOn) {
      undatedCount += 1;
      continue;
    }
    const months = monthsBetween(account.openedOn, asOf);
    if (oldestMonths === null || months > oldestMonths) {
      oldestMonths = months;
      oldestAccountId = account.id;
    }
  }
  if (undatedCount > 0) {
    trace.push({
      rule: 'DQ-MA-001',
      message: `${undatedCount} account(s) have no opened-on date; excluded from credit age.`,
      inputs: { undatedCount },
      output: null,
    });
  }

  if (oldestMonths === null) {
    trace.push({
      rule: 'MA-EXCLUDED',
      message: 'No dated active/closed accounts; the mix & age factor is excluded and its weight renormalized.',
      inputs: { asOf },
      formula: 'MA = excluded when no dated account exists',
      output: null,
    });
    return {
      score: null,
      ageScore: null,
      mixScore: null,
      oldestAccountMonths: null,
      excludedReason: 'NO_DATED_ACCOUNTS',
      trace,
    };
  }

  const ageScore = Math.min(1, oldestMonths / rules.ageMaxMonths);
  const score = 0.6 * ageScore + 0.4 * mixScore;

  trace.push({
    rule: 'MA-001',
    message: 'Credit mix & age: oldest-account tenure plus distinct credit kinds.',
    inputs: {
      asOf,
      oldestAccountId,
      oldestAccountMonths: oldestMonths,
      distinctKinds: kinds.size,
      ageScore: Number(ageScore.toFixed(6)),
      mixScore: Number(mixScore.toFixed(6)),
    },
    formula: 'MA = 0.6·min(1, oldestMonths/60) + 0.4·min(1, distinctKinds/3)',
    output: Number(score.toFixed(6)),
  });

  return { score, ageScore, mixScore, oldestAccountMonths: oldestMonths, excludedReason: null, trace };
}
