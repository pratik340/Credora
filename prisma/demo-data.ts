/**
 * Pure demo-data module for the seeder.
 *
 * Everything synthetic about the DEMO profile is defined and derived here —
 * plain data in (a `now` anchor), plain data out (drafts and engine inputs).
 * No Prisma client, no I/O: `seed.ts` persists what this module returns.
 * Keeping it pure makes the dataset unit-testable (late-payment counts,
 * utilization ratio, per-day engine variation) without a database.
 *
 * Data honesty (locked decision): every value here is synthetic sample data.
 * The entered bureau score of 712 is a SAMPLE the demo user "entered" — it is
 * never presented as bureau-verified or as calculated by Credora; the
 * product's own labeling (DemoBanner on every DEMO surface + the score card's
 * "entered by you" disclaimer) renders that disclosure wherever it shows.
 */
import {
  actionPlan,
  analyzeProfile,
  enquiries,
  utilization,
  DEFAULT_RULES,
  type AccountInput,
  type EnquiryInput,
  type PaymentInput,
  type ProfileAnalysis,
} from '@credora/engine';
import { z } from 'zod';
import { passwordSchema } from '../apps/web/src/schemas/auth';

/** The demo identity's fixed email — the login the runbook documents. */
export const DEMO_EMAIL = 'demo@credora.example';

/** Backdated snapshots cover the previous 10 UTC days (offsets 1..10). */
export const SNAPSHOT_DAYS = 10;

/**
 * DEMO_PASSWORD gate: the registration schema's strength rules plus a
 * 12-character floor, checked up front (Zod accumulates min() checks rather
 * than overriding, so the floor needs its own explicit test to name itself).
 * A password the register flow would reject must never seed a login the
 * ordinary path cannot authenticate.
 */
export function buildDemoPasswordSchema(): z.ZodType<string, z.ZodTypeDef, unknown> {
  return passwordSchema.min(12, 'DEMO_PASSWORD must be at least 12 characters');
}

/** Trim, then validate DEMO_PASSWORD. Unset or blank is the valid off state. */
export function parseDemoPassword(
  raw: string | undefined,
): { ok: true; password: string | null } | { ok: false; message: string } {
  if (raw === undefined) return { ok: true, password: null };
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: true, password: null };
  if (trimmed.length < 12) {
    return { ok: false, message: 'DEMO_PASSWORD must be at least 12 characters' };
  }
  const parsed = passwordSchema.safeParse(trimmed);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'DEMO_PASSWORD is not acceptable' };
  }
  return { ok: true, password: parsed.data };
}

/**
 * Fail-closed production guard: a loginable demo account must never exist in
 * production, so seeding with an explicit NODE_ENV=production while
 * DEMO_PASSWORD is present is forbidden — ANY value counts, including empty
 * or whitespace-only (those are set-and-invalid, not an off state). Only the
 * exact string "production" triggers it: the seed script routinely runs with
 * NODE_ENV undefined, and every other value keeps the current behavior.
 */
export function assertNoDemoLoginInProduction(
  nodeEnv: string | undefined,
  rawDemoPassword: string | undefined,
): { ok: true } | { ok: false; message: string } {
  if (nodeEnv !== 'production') return { ok: true };
  if (rawDemoPassword === undefined) return { ok: true };
  return {
    ok: false,
    message:
      'DEMO_PASSWORD is set in production; demo login is forbidden outside non-production environments. Unset DEMO_PASSWORD before seeding production.',
  };
}

/** UTC midnight, `offsetDays` before `now` — the seeder's backdating anchor. */
export function seedDate(now: Date, offsetDays: number): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offsetDays));
}

/** Whole rupees → BigInt paise (exact integer math). */
function paise(rupees: number): bigint {
  return BigInt(rupees) * 100n;
}

export type DemoPaymentStatus = 'ON_TIME' | 'LATE_30' | 'LATE_60' | 'LATE_90_PLUS' | 'MISSED';

export interface DemoPaymentDraft {
  /** Days before the seed run the installment fell due. */
  dueOffsetDays: number;
  status: DemoPaymentStatus;
  daysLate: number | null;
  /** Whole rupees. */
  amountRupees: number | null;
}

export type DemoAccountType =
  | 'CREDIT_CARD'
  | 'PERSONAL_LOAN'
  | 'HOME_LOAN'
  | 'AUTO_LOAN'
  | 'CONSUMER_EMI'
  | 'BNPL';

export interface DemoAccountDraft {
  type: DemoAccountType;
  lender: string | null;
  /** Whole rupees; null for term loans. */
  creditLimitRupees: number | null;
  /** Whole rupees. */
  currentBalanceRupees: number;
  /** Days before the seed run the account was opened. */
  openedOffsetDays: number;
  tenureMonths: number | null;
  /** Whole rupees; null for revolving lines. */
  monthlyEmiRupees: number | null;
  status: 'ACTIVE' | 'CLOSED' | 'WRITTEN_OFF' | 'SETTLED';
  payments: DemoPaymentDraft[];
}

export type DemoEnquiryPurpose = 'CREDIT_CARD' | 'PERSONAL_LOAN' | 'HOME_LOAN' | 'AUTO_LOAN' | 'OTHER';

export interface DemoEnquiryDraft {
  /** Days before the seed run the hard pull landed. */
  requestedOffsetDays: number;
  purpose: DemoEnquiryPurpose;
  lender: string | null;
}

export interface DemoProfileData {
  /** The user-entered SAMPLE bureau score on the profile — labeled, never bureau data. */
  enteredScore: number;
  isThinFile: boolean;
  /** Whole rupees. */
  monthlyIncomeRupees: number;
  accounts: DemoAccountDraft[];
  enquiries: DemoEnquiryDraft[];
}

/**
 * The demo dataset, anchored on the seed run.
 *
 * Story the data tells (all synthetic):
 * - HDFC card: low utilization (₹38,500 of ₹2,50,000) on a 4-year-old line.
 * - ICICI card: ~85% utilization (₹1,02,000 of ₹1,20,000) — the utilization
 *   finding's driver — carrying the profile's ONLY two late payments
 *   (30 DPD ~5 months back, 60 DPD ~8 months back).
 * - SBI home loan + Bajaj auto loan: clean 12-month EMI records (mix + age).
 * - Enquiries: two home-loan pulls 3 days apart (rate-shopping grouping
 *   demo) plus one standalone card pull.
 *
 * No MISSED or LATE_90_PLUS events and fewer grouped enquiries than the
 * burst threshold, so the engine's plan is the honest one for this data:
 * REDUCE_UTILIZATION only (verified against the engine — see
 * demo-data.test.ts, which asserts the plan the engine actually emits).
 */
export function buildDemoProfileData(now: Date): DemoProfileData {
  const termLoanPayments = (amountRupees: number): DemoPaymentDraft[] => {
    const rows: DemoPaymentDraft[] = [];
    for (let monthsAgo = 1; monthsAgo <= 12; monthsAgo += 1) {
      rows.push({ dueOffsetDays: monthsAgo * 30, status: 'ON_TIME', daysLate: null, amountRupees });
    }
    return rows;
  };

  const iciciCardPayments = (): DemoPaymentDraft[] => {
    const rows = termLoanPayments(18_400);
    // Exactly two late payments, both on the high-utilization card.
    const fiveMonthsBack = rows.find((row) => row.dueOffsetDays === 5 * 30);
    const eightMonthsBack = rows.find((row) => row.dueOffsetDays === 8 * 30);
    if (fiveMonthsBack) {
      fiveMonthsBack.status = 'LATE_30';
      fiveMonthsBack.daysLate = 30;
    }
    if (eightMonthsBack) {
      eightMonthsBack.status = 'LATE_60';
      eightMonthsBack.daysLate = 60;
    }
    return rows;
  };

  return {
    enteredScore: 712,
    isThinFile: false,
    monthlyIncomeRupees: 145_000,
    accounts: [
      {
        type: 'CREDIT_CARD',
        lender: 'HDFC Bank',
        creditLimitRupees: 250_000,
        currentBalanceRupees: 38_500,
        openedOffsetDays: 1_460,
        tenureMonths: null,
        monthlyEmiRupees: null,
        status: 'ACTIVE',
        payments: termLoanPayments(18_400),
      },
      {
        type: 'CREDIT_CARD',
        lender: 'ICICI Bank',
        creditLimitRupees: 120_000,
        currentBalanceRupees: 102_000,
        openedOffsetDays: 980,
        tenureMonths: null,
        monthlyEmiRupees: null,
        status: 'ACTIVE',
        payments: iciciCardPayments(),
      },
      {
        type: 'HOME_LOAN',
        lender: 'SBI',
        creditLimitRupees: null,
        currentBalanceRupees: 3_420_000,
        openedOffsetDays: 1_100,
        tenureMonths: 240,
        monthlyEmiRupees: 24_125,
        status: 'ACTIVE',
        payments: termLoanPayments(24_125),
      },
      {
        type: 'AUTO_LOAN',
        lender: 'Bajaj Finserv',
        creditLimitRupees: null,
        currentBalanceRupees: 210_000,
        openedOffsetDays: 720,
        tenureMonths: 60,
        monthlyEmiRupees: 9_860,
        status: 'ACTIVE',
        payments: termLoanPayments(9_860),
      },
    ],
    enquiries: [
      { requestedOffsetDays: 6, purpose: 'HOME_LOAN', lender: 'SBI' },
      { requestedOffsetDays: 9, purpose: 'HOME_LOAN', lender: 'HDFC Bank' },
      { requestedOffsetDays: 21, purpose: 'CREDIT_CARD', lender: 'Axis Bank' },
    ],
  };
}

/**
 * Engine input for one instant: accounts, payments and enquiries dated
 * relative to the seed anchor `now`, as they existed at `asOf`. Historical
 * days get the SAME rows — the engine's own windows (trailing 24 months of
 * payments, 6 months of enquiries, history age) decide what each day sees.
 * This is what makes the backdated snapshots actual per-day engine results:
 * nothing is rescaled or tuned per day.
 */
export function toEngineInputForDay(
  data: DemoProfileData,
  now: Date,
  asOf: Date,
): { accounts: AccountInput[]; payments: PaymentInput[]; enquiries: EnquiryInput[]; asOf: string } {
  const accounts: AccountInput[] = data.accounts.map((draft) => ({
    id: `${draft.type}-${draft.lender ?? 'account'}`,
    type: draft.type,
    creditLimitPaise: draft.creditLimitRupees === null ? null : paise(draft.creditLimitRupees),
    currentBalancePaise: paise(draft.currentBalanceRupees),
    status: draft.status,
    openedOn: seedDate(now, draft.openedOffsetDays).toISOString().slice(0, 10),
  }));
  const payments: PaymentInput[] = data.accounts.flatMap((draft) =>
    draft.payments.map((payment) => ({
      accountId: `${draft.type}-${draft.lender ?? 'account'}`,
      dueOn: seedDate(now, payment.dueOffsetDays).toISOString().slice(0, 10),
      status: payment.status,
    })),
  );
  const enquiryInputs: EnquiryInput[] = data.enquiries.map((draft) => ({
    id: `${draft.purpose}-${draft.requestedOffsetDays}`,
    requestedOn: seedDate(now, draft.requestedOffsetDays).toISOString().slice(0, 10),
    purpose: draft.purpose,
  }));
  return { accounts, payments, enquiries: enquiryInputs, asOf: asOf.toISOString() };
}

/** Full engine analysis for one instant (the number a snapshot or the dashboard would show). */
export function analyzeForDay(data: DemoProfileData, now: Date, asOf: Date): ProfileAnalysis {
  return analyzeProfile(toEngineInputForDay(data, now, asOf), DEFAULT_RULES);
}

/**
 * The engine-generated plan for the as-seeded data — persisted verbatim by
 * the seeder, never hand-authored. The enquiry-burst input mirrors the plan
 * service's deriveEnquiryBurst exactly: the engine's grouped count against
 * DEFAULT_RULES.enquiryBurstThreshold.
 */
export function buildEnginePlan(data: DemoProfileData, now: Date) {
  const input = toEngineInputForDay(data, now, now);
  const burst =
    enquiries(input.enquiries, input.asOf, DEFAULT_RULES).groupedCountInWindow >=
    DEFAULT_RULES.enquiryBurstThreshold;
  return actionPlan(input.accounts, [], burst, input.asOf, DEFAULT_RULES);
}

/**
 * Aggregate utilization for the as-seeded data at the seed anchor — computed
 * against `now` so the ratio matches the dashboard's first analysis.
 */
export function utilizationAtSeed(data: DemoProfileData, now: Date): ReturnType<typeof utilization> {
  return utilization(toEngineInputForDay(data, now, now).accounts, DEFAULT_RULES);
}
