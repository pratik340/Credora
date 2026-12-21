'use server';

import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { rupeeStringToPaise } from '@/lib/profile/format';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import {
  addAccountToProfile,
  addEnquiryToProfile,
  addPaymentToAccount,
  createUserProfile,
  saveProfileBasics,
} from '@/lib/profile/service';
import {
  accountInputSchema,
  enquiryInputSchema,
  paymentInputSchema,
  profileBasicsSchema,
} from '@/schemas/profile';
import type { NewAccount, NewPayment, NewEnquiry } from '@/lib/profile/profile-db';
import type { ProfileActionResult } from '@/lib/profile/action-result';

/**
 * Server actions for the P2 entry flows. Thin shells: session → Zod boundary
 * → BigInt paise → service. Every failure collapses into a generic message;
 * field-level errors are raised client-side by the same schemas.
 */

function errorText(code: string): string {
  switch (code) {
    case 'INVALID_INPUT':
      return 'Please check the form and try again.';
    case 'NOT_FOUND':
      return 'We could not find that profile. Add one from the dashboard first.';
    case 'FORBIDDEN':
      return 'That record does not belong to your account.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

/** Fresh store per call: request-scoped like the auth context wiring. */
function profileStore(): PrismaProfileStore {
  return new PrismaProfileStore(prisma);
}

async function requireUserId(): Promise<string | null> {
  const session = await getServerSession(authOptions);
  return session?.user.id ?? null;
}

export async function createProfileAction(input: {
  score: number | null;
  isThinFile: boolean;
  monthlyIncome: string | null;
}): Promise<ProfileActionResult> {
  const parsed = profileBasicsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: errorText('INVALID_INPUT') };

  const userId = await requireUserId();
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const basics = {
    score: parsed.data.score,
    isThinFile: parsed.data.isThinFile,
    monthlyIncomePaise:
      parsed.data.monthlyIncome === null ? null : rupeeStringToPaise(parsed.data.monthlyIncome),
  };
  const result = await createUserProfile(profileStore(), userId, basics);
  if (!result.ok) return { ok: false, error: errorText(result.code) };
  return { ok: true, message: 'Profile created. Add your accounts to see your analysis.' };
}

export async function saveProfileBasicsAction(input: {
  profileId: string;
  score: number | null;
  isThinFile: boolean;
  monthlyIncome: string | null;
}): Promise<ProfileActionResult> {
  const parsed = profileBasicsSchema.safeParse({
    score: input.score,
    isThinFile: input.isThinFile,
    monthlyIncome: input.monthlyIncome,
  });
  if (!parsed.success) return { ok: false, error: errorText('INVALID_INPUT') };

  const userId = await requireUserId();
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const basics = {
    score: parsed.data.score,
    isThinFile: parsed.data.isThinFile,
    monthlyIncomePaise:
      parsed.data.monthlyIncome === null ? null : rupeeStringToPaise(parsed.data.monthlyIncome),
  };
  const result = await saveProfileBasics(profileStore(), userId, input.profileId, basics);
  if (!result.ok) return { ok: false, error: errorText(result.code) };
  return {
    ok: true,
    message: result.value.forked
      ? 'Saved as your own copy — the sample profile stays unchanged.'
      : 'Profile updated.',
    forked: result.value.forked,
  };
}

function paiseOrNull(rupees: string | null): bigint | null {
  return rupees === null ? null : rupeeStringToPaise(rupees);
}

function dateOrNull(iso: string | null): Date | null {
  return iso === null ? null : new Date(`${iso}T00:00:00.000Z`);
}

export async function addAccountAction(input: {
  type: string;
  lender: string | null;
  creditLimit: string | null;
  currentBalance: string;
  openedOn: string | null;
  tenureMonths: number | null;
  monthlyEmi: string | null;
  status: string;
}): Promise<ProfileActionResult> {
  const parsed = accountInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: errorText('INVALID_INPUT') };

  const userId = await requireUserId();
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const data: NewAccount = {
    type: parsed.data.type,
    lender: parsed.data.lender,
    creditLimitPaise: paiseOrNull(parsed.data.creditLimit),
    currentBalancePaise: rupeeStringToPaise(parsed.data.currentBalance),
    openedOn: dateOrNull(parsed.data.openedOn),
    tenureMonths: parsed.data.tenureMonths,
    monthlyEmiPaise: paiseOrNull(parsed.data.monthlyEmi),
    status: parsed.data.status,
  };
  const result = await addAccountToProfile(profileStore(), userId, data);
  if (!result.ok) return { ok: false, error: errorText(result.code) };
  return {
    ok: true,
    message: result.value.forked
      ? 'Account added to your own copy — the sample profile stays unchanged.'
      : 'Account added.',
  };
}

export async function addPaymentAction(input: {
  accountId: string;
  dueOn: string;
  status: string;
  daysLate: number | null;
  amount: string | null;
}): Promise<ProfileActionResult> {
  const parsed = paymentInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: errorText('INVALID_INPUT') };

  const userId = await requireUserId();
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const data: NewPayment = {
    dueOn: new Date(`${parsed.data.dueOn}T00:00:00.000Z`),
    status: parsed.data.status,
    daysLate: parsed.data.daysLate ?? 0,
    amountPaise: paiseOrNull(parsed.data.amount),
  };
  const result = await addPaymentToAccount(profileStore(), userId, parsed.data.accountId, data);
  if (!result.ok) return { ok: false, error: errorText(result.code) };
  return {
    ok: true,
    message: result.value.forked
      ? 'Payment recorded on your own copy — the sample profile stays unchanged.'
      : 'Payment recorded.',
  };
}

export async function addEnquiryAction(input: {
  requestedOn: string;
  purpose: string;
  lender: string | null;
}): Promise<ProfileActionResult> {
  const parsed = enquiryInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: errorText('INVALID_INPUT') };

  const userId = await requireUserId();
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const data: NewEnquiry = {
    requestedOn: new Date(`${parsed.data.requestedOn}T00:00:00.000Z`),
    purpose: parsed.data.purpose,
    lender: parsed.data.lender,
  };
  const result = await addEnquiryToProfile(profileStore(), userId, data);
  if (!result.ok) return { ok: false, error: errorText(result.code) };
  return { ok: true, message: 'Enquiry added.' };
}
