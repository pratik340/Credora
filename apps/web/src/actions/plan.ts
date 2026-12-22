'use server';

import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { PrismaPlanStore } from '@/lib/plan/plan-db';
import { generatePlan, transitionItem, dismissPlan } from '@/lib/plan/service';
import type { ItemResolution } from '@/lib/plan/types';
import type { ProfileActionResult } from '@/lib/profile/action-result';
import {
  dismissPlanInputSchema,
  itemResolutionInputSchema,
} from '@/schemas/plan';

/**
 * Server actions for the P3b plan surfaces. Thin shells: session → Zod
 * boundary → plan service. Every failure collapses into a generic message;
 * ownership is re-derived inside the service from the session's userId —
 * never from a client-supplied id alone.
 *
 * No money crosses this boundary in either direction: plan actions carry
 * ids and a resolution only, and the card's pay-down amount is formatted
 * server-side (BigInt paise → ₹ string at the display edge, blueprint §7).
 */

function errorText(code: string): string {
  switch (code) {
    case 'INVALID_INPUT':
      return 'Please check the form and try again.';
    case 'NOT_FOUND':
      return 'We could not find that plan. It may have been replaced — refresh the page.';
    case 'FORBIDDEN':
      return 'That record does not belong to your account.';
    case 'ITEM_NOT_PENDING':
      return 'That step was already handled.';
    case 'PLAN_NOT_ACTIVE':
      return 'That plan is no longer active — generate a fresh one.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

function planStore(): PrismaPlanStore {
  return new PrismaPlanStore(prisma);
}

async function requireUserId(): Promise<string | null> {
  const session = await getServerSession(authOptions);
  return session?.user.id ?? null;
}

/** Generates a fresh plan for the current profile, superseding the active one atomically. */
export async function generatePlanAction(): Promise<ProfileActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const profile = await new PrismaProfileStore(prisma).findCurrentProfile(userId);
  if (!profile) {
    return { ok: false, error: 'Add a profile first — there is nothing to plan for yet.' };
  }

  // The caller owns the clock (the engine never reads one) — asOf is taken
  // here and persisted as the plan's generatedAt, the overdue cutoff.
  const result = await generatePlan(planStore(), userId, profile, new Date());
  if (!result.ok) return { ok: false, error: errorText(result.code) };
  if (result.value.planId === null) {
    return { ok: true, message: 'Your profile looks healthy right now — no action steps needed.' };
  }
  return {
    ok: true,
    message: result.value.forked
      ? 'Plan created on your own copy — the sample profile stays unchanged.'
      : 'Your action plan is ready below.',
  };
}

/** Resolves one pending plan item — DONE or SKIPPED, both terminal. */
export async function transitionItemAction(input: {
  itemId: string;
  resolution: ItemResolution;
}): Promise<ProfileActionResult> {
  const parsed = itemResolutionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: errorText('INVALID_INPUT') };

  const userId = await requireUserId();
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const result = await transitionItem(
    planStore(),
    userId,
    parsed.data.itemId,
    parsed.data.resolution,
    new Date(),
  );
  if (!result.ok) return { ok: false, error: errorText(result.code) };
  return {
    ok: true,
    message: result.value.forked
      ? 'Recorded on your own copy — the sample profile stays unchanged.'
      : result.value.status === 'DONE'
        ? 'Marked done — your next analysis reflects it.'
        : 'Step skipped — you can generate a fresh plan anytime.',
  };
}

/** Explicitly dismisses an active plan (idempotent). */
export async function dismissPlanAction(input: { planId: string }): Promise<ProfileActionResult> {
  const parsed = dismissPlanInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: errorText('INVALID_INPUT') };

  const userId = await requireUserId();
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const result = await dismissPlan(planStore(), userId, parsed.data.planId);
  if (!result.ok) return { ok: false, error: errorText(result.code) };
  return {
    ok: true,
    message: result.value.applied
      ? 'Plan dismissed. Generate a fresh one whenever you like.'
      : 'That plan was already resolved or dismissed.',
  };
}
