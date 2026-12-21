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

export interface AccountInput {
  id: string;
  type: AccountType;
  creditLimitPaise: bigint | null;
  currentBalancePaise: bigint | null;
}

export interface TraceEntry {
  rule: string;
  message: string;
  inputs?: Readonly<Record<string, string | number | boolean | null>>;
  formula?: string;
  output?: string | number | boolean | null;
}
