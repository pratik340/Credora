/**
 * Plain TypeScript row types for the P2 profile domain.
 *
 * These mirror the Prisma models but carry no Prisma imports, so the service
 * layer, the engine adapter, and the UI components stay testable without a
 * database client. Money is BigInt paise everywhere — never a float.
 */

export type ProfileSource = 'USER_ENTERED' | 'DEMO';

export type ScoreBand = 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR' | 'BAD';

export type AccountType =
  | 'CREDIT_CARD'
  | 'PERSONAL_LOAN'
  | 'HOME_LOAN'
  | 'AUTO_LOAN'
  | 'CONSUMER_EMI'
  | 'BNPL';

export type AccountStatus = 'ACTIVE' | 'CLOSED' | 'WRITTEN_OFF' | 'SETTLED';

export type PaymentStatus = 'ON_TIME' | 'LATE_30' | 'LATE_60' | 'LATE_90_PLUS' | 'MISSED';

export type EnquiryPurpose = 'CREDIT_CARD' | 'PERSONAL_LOAN' | 'HOME_LOAN' | 'AUTO_LOAN' | 'OTHER';

export interface PaymentRow {
  id: string;
  accountId: string;
  dueOn: Date;
  status: PaymentStatus;
  daysLate: number;
  amountPaise: bigint | null;
  reportedOn: Date | null;
  /** Explicit outstanding-obligation resolution (locked decision 1); null = still outstanding. */
  resolvedAt: Date | null;
}

export interface AccountRow {
  id: string;
  profileId: string;
  type: AccountType;
  lender: string | null;
  creditLimitPaise: bigint | null;
  currentBalancePaise: bigint;
  openedOn: Date | null;
  tenureMonths: number | null;
  monthlyEmiPaise: bigint | null;
  status: AccountStatus;
  statusChangedOn: Date | null;
  payments: PaymentRow[];
}

export interface EnquiryRow {
  id: string;
  profileId: string;
  requestedOn: Date;
  purpose: EnquiryPurpose;
  lender: string | null;
}

export interface ProfileRow {
  id: string;
  userId: string;
  source: ProfileSource;
  isCurrent: boolean;
  score: number | null;
  scoreBand: ScoreBand | null;
  isThinFile: boolean;
  monthlyIncomePaise: bigint | null;
  createdAt: Date;
  accounts: AccountRow[];
  enquiries: EnquiryRow[];
}

/** Basics a user edits on the profile form. */
export interface ProfileBasics {
  score: number | null;
  isThinFile: boolean;
  monthlyIncomePaise: bigint | null;
}
