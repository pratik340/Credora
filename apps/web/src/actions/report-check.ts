'use server';

import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { PrismaReportCheckStore } from '@/lib/report-check/store';
import { runReportCheck } from '@/lib/report-check/service';
import { reportCheckInputSchema } from '@/schemas/report-check';
import type { ProfileActionResult } from '@/lib/profile/action-result';

/**
 * Server action for the P4 report-checker surface. Thin shell: session →
 * Zod boundary → service. The checker runs on the session's CURRENT profile —
 * no profile id is accepted from the client, so there is nothing to forge.
 * Findings only are persisted; the entered report details are never stored
 * (locked decision A3).
 */
export async function runReportCheckAction(input: unknown): Promise<ProfileActionResult> {
  const parsed = reportCheckInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Please check the details and try again.' };

  const session = await getServerSession(authOptions);
  const userId = session?.user.id ?? null;
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const profile = await new PrismaProfileStore(prisma).findCurrentProfile(userId);
  if (!profile) {
    return { ok: false, error: 'Add a profile first — there is nothing to check against yet.' };
  }

  const result = await runReportCheck(
    new PrismaReportCheckStore(prisma),
    userId,
    profile,
    parsed.data,
    new Date(),
  );
  if (!result.ok) {
    return { ok: false, error: 'That record does not belong to your account.' };
  }

  const findingCount = result.value.result.findings.length;
  return {
    ok: true,
    message: result.value.forked
      ? `Checked on your own copy — the sample profile stays unchanged. ${findingCount === 0 ? 'No inconsistencies found.' : `${findingCount} potential inconsistenc${findingCount === 1 ? 'y' : 'ies'} found below.`}`
      : findingCount === 0
        ? 'No inconsistencies found in the details you entered.'
        : `${findingCount} potential inconsistenc${findingCount === 1 ? 'y' : 'ies'} found — see the findings below.`,
    forked: result.value.forked,
  };
}
