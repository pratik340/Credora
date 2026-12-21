import type { ProfileInput, AccountInput, PaymentInput, EnquiryInput } from '@credora/engine';
import type { ProfileRow, AccountRow } from './types';

/**
 * Pure adapter: stored profile rows → engine ProfileInput.
 * BigInt paise flows through untouched (the engine's native money type);
 * Dates become ISO strings because the engine never reads clocks or DB rows.
 */

function isoOrNull(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}

function toEngineAccount(account: AccountRow): AccountInput {
  return {
    id: account.id,
    type: account.type,
    creditLimitPaise: account.creditLimitPaise,
    currentBalancePaise: account.currentBalancePaise,
    status: account.status,
    openedOn: isoOrNull(account.openedOn),
    statusChangeOn: isoOrNull(account.statusChangedOn),
  };
}

export function toEngineInput(profile: ProfileRow, asOfIso: string): ProfileInput {
  const accounts: AccountInput[] = profile.accounts.map(toEngineAccount);
  const payments: PaymentInput[] = profile.accounts.flatMap((account) =>
    account.payments.map((payment) => ({
      accountId: payment.accountId,
      dueOn: payment.dueOn.toISOString(),
      status: payment.status,
    })),
  );
  const enquiries: EnquiryInput[] = profile.enquiries.map((enquiry) => ({
    id: enquiry.id,
    requestedOn: enquiry.requestedOn.toISOString(),
    purpose: enquiry.purpose,
  }));
  return { accounts, payments, enquiries, asOf: asOfIso };
}
