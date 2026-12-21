import { z } from 'zod';

/**
 * Zod validation for every P2 profile trust boundary (blueprint security
 * posture): forms and server actions parse through these schemas before any
 * value reaches the service layer or the engine.
 *
 * Money crosses the boundary as a rupee decimal STRING — never a JSON number
 * (blueprint §7). Identity documents are structurally impossible: the schemas
 * are strict, so a payload carrying a PAN/Aadhaar/card-number field is
 * rejected outright rather than silently stripped.
 */

/** Rupee amount as typed by a user: whole rupees with an optional 2-decimal paise part. */
export const rupeeAmountSchema = z
  .string()
  .regex(/^[0-9]+(\.[0-9]{1,2})?$/, 'Enter an amount in rupees, like 1500 or 1500.50');

/** ISO calendar date (YYYY-MM-DD) that actually parses. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD')
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Enter a real calendar date');

const optionalLender = z.string().trim().max(60, 'Keep the lender name under 60 characters');

/** Strict: unknown keys (e.g. panNumber, aadhaarNumber) are rejected. */
export const profileBasicsSchema = z
  .object({
    score: z
      .number()
      .int()
      .min(300, 'Credit scores run from 300 to 900')
      .max(900, 'Credit scores run from 300 to 900')
      .nullable(),
    isThinFile: z.boolean(),
    // Rupee decimal string, optional — converted to BigInt paise in the action.
    monthlyIncome: rupeeAmountSchema.nullable(),
  })
  .strict();

const ACCOUNT_TYPES = ['CREDIT_CARD', 'PERSONAL_LOAN', 'HOME_LOAN', 'AUTO_LOAN', 'CONSUMER_EMI', 'BNPL'] as const;
const ACCOUNT_STATUSES = ['ACTIVE', 'CLOSED', 'WRITTEN_OFF', 'SETTLED'] as const;

export const accountInputSchema = z
  .object({
    type: z.enum(ACCOUNT_TYPES),
    lender: optionalLender.nullable(),
    // Required for revolving lines (CREDIT_CARD/BNPL) — enforced by refine below.
    creditLimit: rupeeAmountSchema.nullable(),
    currentBalance: rupeeAmountSchema,
    openedOn: isoDateSchema.nullable(),
    tenureMonths: z.number().int().min(1).max(480).nullable(),
    monthlyEmi: rupeeAmountSchema.nullable(),
    status: z.enum(ACCOUNT_STATUSES),
  })
  .strict()
  .refine(
    (value) => value.type !== 'CREDIT_CARD' && value.type !== 'BNPL' || value.creditLimit !== null,
    { message: 'Revolving accounts (credit card, BNPL) need a credit limit' },
  );

const PAYMENT_STATUSES = ['ON_TIME', 'LATE_30', 'LATE_60', 'LATE_90_PLUS', 'MISSED'] as const;

export const paymentInputSchema = z
  .object({
    accountId: z.string().min(1).max(64),
    dueOn: isoDateSchema,
    status: z.enum(PAYMENT_STATUSES),
    daysLate: z.number().int().min(0).max(3650).nullable(),
    amount: rupeeAmountSchema.nullable(),
  })
  .strict();

const ENQUIRY_PURPOSES = ['CREDIT_CARD', 'PERSONAL_LOAN', 'HOME_LOAN', 'AUTO_LOAN', 'OTHER'] as const;

export const enquiryInputSchema = z
  .object({
    requestedOn: isoDateSchema,
    purpose: z.enum(ENQUIRY_PURPOSES),
    lender: optionalLender.nullable(),
  })
  .strict();

export type ProfileBasicsInput = z.infer<typeof profileBasicsSchema>;
export type AccountFormInput = z.infer<typeof accountInputSchema>;
export type PaymentFormInput = z.infer<typeof paymentInputSchema>;
export type EnquiryFormInput = z.infer<typeof enquiryInputSchema>;
