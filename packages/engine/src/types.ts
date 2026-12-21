/** Pure engine input types. These deliberately mirror the data needed by the rules,
 * not Prisma models, so the engine remains framework- and database-independent.
 */
export type AccountType =
  | 'CREDIT_CARD'
  | 'BNPL'
  | 'PERSONAL_LOAN'
  | 'HOME_LOAN'
  | 'AUTO_LOAN'
  | 'CONSUMER_EMI';

export type AccountStatus = 'ACTIVE' | 'CLOSED' | 'WRITTEN_OFF' | 'SETTLED';

export interface AccountInput {
  id: string;
  type: AccountType;
  creditLimitPaise: bigint | null;
  currentBalancePaise: bigint | null;
  /** Defaults to ACTIVE when omitted. WRITTEN_OFF/SETTLED feed one synthetic max-severity payment event. */
  status?: AccountStatus;
  /** ISO date opened; null/omitted excludes the account from credit-age (surfaced as a DQ finding). */
  openedOn?: string | null;
  /** ISO date the account became WRITTEN_OFF/SETTLED — the synthetic event's date. Persisted as Prisma `Account.statusChangedOn` (migration 20261221190000); absent dates emit DQ-PH-001 and exclude the synthetic event. */
  statusChangeOn?: string | null;
}

export type PaymentStatus = 'ON_TIME' | 'LATE_30' | 'LATE_60' | 'LATE_90_PLUS' | 'MISSED';

/**
 * An overdue obligation that is STILL OUTSTANDING as of the analysis `asOf`
 * date — the explicit current-overdue contract (blueprint rev 3, §6).
 *
 * Historical PaymentInputs are scoring history, never a statement about what
 * is owed today: a lone late/missed event does not, by itself, mean an
 * obligation is currently outstanding. Only callers who know the obligation
 * is genuinely unpaid as of `asOf` (from the profile's current state) pass
 * it here; actionPlan consumes ONLY this contract for PAY_OVERDUE and never
 * infers current overdue from payment history.
 */
export interface OverdueObligationInput {
  /** Account carrying the outstanding obligation. */
  accountId: string;
  /** ISO date the outstanding obligation fell due. */
  dueOn: string;
}

export interface PaymentInput {
  accountId: string;
  /** ISO date the payment was due — drives the 24-month window and recency weight. */
  dueOn: string;
  status: PaymentStatus;
}

export type EnquiryPurpose = 'CREDIT_CARD' | 'PERSONAL_LOAN' | 'HOME_LOAN' | 'AUTO_LOAN' | 'OTHER';

export interface EnquiryInput {
  id: string;
  /** ISO date of the hard pull. */
  requestedOn: string;
  purpose: EnquiryPurpose;
}

export interface TraceEntry {
  rule: string;
  message: string;
  inputs?: Readonly<Record<string, string | number | boolean | null>>;
  formula?: string;
  output?: string | number | boolean | null;
}
