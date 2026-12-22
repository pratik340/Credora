import {
  parsePaise,
  serializePaise,
  type AccountStatus,
  type AccountType,
  type EnquiryPurpose,
  type PaymentStatus,
  type ProfileInput,
} from '@credora/engine';

/**
 * Serialization for the simulator's server → client boundary. The engine input
 * is JSON-safe EXCEPT its BigInt paise fields — they cross as base-10 strings
 * (blueprint §7: one serializer out, parsed back digit-exact; BigInt is never
 * JSON-serialized, money is never a JSON number). The engine itself runs
 * unchanged on the client from the parsed-back input.
 */

export interface SerializedSimulatorInput {
  accounts: {
    id: string;
    type: AccountType;
    creditLimitPaise: string | null;
    currentBalancePaise: string | null;
    status?: AccountStatus;
    openedOn?: string | null;
    statusChangeOn?: string | null;
  }[];
  payments: { accountId: string; dueOn: string; status: PaymentStatus }[];
  enquiries: { id: string; requestedOn: string; purpose: EnquiryPurpose }[];
  asOf: string;
}

/** Label for an adjustable account — from the stored row, display string only. */
export interface SimulatorAccountLabel {
  id: string;
  label: string;
}

export function serializeEngineInput(input: ProfileInput): SerializedSimulatorInput {
  return {
    accounts: input.accounts.map((account) => ({
      id: account.id,
      type: account.type,
      creditLimitPaise: account.creditLimitPaise === null ? null : serializePaise(account.creditLimitPaise),
      currentBalancePaise: account.currentBalancePaise === null ? null : serializePaise(account.currentBalancePaise),
      status: account.status,
      openedOn: account.openedOn,
      statusChangeOn: account.statusChangeOn,
    })),
    payments: input.payments.map((payment) => ({
      accountId: payment.accountId,
      dueOn: payment.dueOn,
      status: payment.status,
    })),
    enquiries: input.enquiries.map((enquiry) => ({
      id: enquiry.id,
      requestedOn: enquiry.requestedOn,
      purpose: enquiry.purpose,
    })),
    asOf: input.asOf,
  };
}

export function parseSerializedInput(serialized: SerializedSimulatorInput): ProfileInput {
  return {
    accounts: serialized.accounts.map((account) => ({
      id: account.id,
      type: account.type,
      creditLimitPaise: account.creditLimitPaise === null ? null : parsePaise(account.creditLimitPaise),
      currentBalancePaise: account.currentBalancePaise === null ? null : parsePaise(account.currentBalancePaise),
      status: account.status,
      openedOn: account.openedOn,
      statusChangeOn: account.statusChangeOn,
    })),
    payments: serialized.payments.map((payment) => ({
      accountId: payment.accountId,
      dueOn: payment.dueOn,
      status: payment.status,
    })),
    enquiries: serialized.enquiries.map((enquiry) => ({
      id: enquiry.id,
      requestedOn: enquiry.requestedOn,
      purpose: enquiry.purpose,
    })),
    asOf: serialized.asOf,
  };
}
