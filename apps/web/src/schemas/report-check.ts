import { z } from 'zod';
import { parseIsoDate } from '@credora/engine';

import { rupeeAmountSchema } from './profile';

/**
 * Zod validation for the P4 report-checker trust boundary.
 *
 * The form carries STRUCTURED highlights the user adds from their downloaded
 * report — never a raw paste, never an upload (locked decision A6). The
 * schemas are strict: unknown keys (e.g. panNumber, aadhaarNumber) are
 * rejected outright, matching the profile boundary's posture.
 *
 * Validation deliberately does NOT reject internally inconsistent report
 * values (a negative or fractional days-past-due, a closure date on an ACTIVE
 * account): those are exactly what the engine's RC-* rules surface as
 * findings for the user to correct. Rejecting them here would silence the
 * checker. Only structural garbage — identity-document-shaped text,
 * impossible calendar dates, malformed money — is refused at the boundary.
 */

/**
 * ISO calendar date (YYYY-MM-DD) with STRICT calendar validation — the
 * engine's parseIsoDate round-trips the parsed components and rejects
 * impossible dates (2026-02-30, non-leap Feb 29) that Date.parse silently
 * normalizes. Report details are exactly where such typos matter.
 */
const strictIsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD')
  .refine(
    (value) => {
      try {
        parseIsoDate(value);
        return true;
      } catch {
        return false;
      }
    },
    'Enter a real calendar date',
  );

/**
 * Free text that a user might mistakenly paste a document number into.
 * PAN (AAAAA9999A), Aadhaar (12 consecutive digits) and card-number
 * (13–19 consecutive digits) shapes are refused with one shared message.
 */
const documentNumberMessage = 'Do not enter identity document numbers here — only names and dates.';
const personalTextSchema = z
  .string()
  .trim()
  .max(80, 'Keep this under 80 characters')
  .refine((value) => !/\b[A-Z]{5}\d{4}[A-Z]\b/i.test(value), documentNumberMessage)
  .refine((value) => !/\b\d{12}\b/.test(value), documentNumberMessage)
  .refine((value) => !/\b\d{13,19}\b/.test(value), documentNumberMessage);

const optionalPersonalText = personalTextSchema.nullable();

const ACCOUNT_TYPES = ['CREDIT_CARD', 'PERSONAL_LOAN', 'HOME_LOAN', 'AUTO_LOAN', 'CONSUMER_EMI', 'BNPL'] as const;
const ACCOUNT_STATUSES = ['ACTIVE', 'CLOSED', 'WRITTEN_OFF', 'SETTLED'] as const;
const PAYMENT_STATUSES = ['ON_TIME', 'LATE_30', 'LATE_60', 'LATE_90_PLUS', 'MISSED'] as const;

export const reportAccountSchema = z
  .object({
    /** The user-facing row label (A1, A2, …) — the engine's locator uses exactly this id. */
    id: z.string().trim().min(1).max(16),
    type: z.enum(ACCOUNT_TYPES),
    status: z.enum(ACCOUNT_STATUSES),
    lender: optionalPersonalText,
    creditLimit: rupeeAmountSchema.nullable(),
    currentBalance: rupeeAmountSchema.nullable(),
    openedOn: strictIsoDateSchema.nullable(),
    closedOn: strictIsoDateSchema.nullable(),
  })
  .strict();

/**
 * Days-past-due crosses as a string and is NOT range-checked here: the
 * engine's RC-DPD-001/RC-DPD-002 findings exist to flag values that
 * contradict their status bucket or are not whole non-negative numbers.
 * Only "looks like a number at all" is validated structurally.
 */
const reportedDaysLate = z
  .string()
  .trim()
  .max(12)
  .regex(/^-?\d+(\.\d+)?$/, 'Enter days past due as a number, like 15')
  .nullable();

export const reportPaymentSchema = z
  .object({
    accountId: z.string().trim().min(1).max(16),
    dueOn: strictIsoDateSchema,
    status: z.enum(PAYMENT_STATUSES),
    daysLate: reportedDaysLate,
  })
  .strict();

export const reportCheckInputSchema = z
  .object({
    reportFullName: optionalPersonalText,
    reportDateOfBirth: strictIsoDateSchema.nullable(),
    profileFullName: optionalPersonalText,
    profileDateOfBirth: strictIsoDateSchema.nullable(),
    accounts: z.array(reportAccountSchema).max(50),
    payments: z.array(reportPaymentSchema).max(200),
  })
  .strict()
  .refine(
    (value) => value.payments.every((payment) => value.accounts.some((account) => account.id === payment.accountId)),
    { message: 'Each payment must reference one of the accounts you entered' },
  );

export type ReportCheckFormInput = z.infer<typeof reportCheckInputSchema>;
export type ReportAccountFormInput = z.infer<typeof reportAccountSchema>;
export type ReportPaymentFormInput = z.infer<typeof reportPaymentSchema>;
