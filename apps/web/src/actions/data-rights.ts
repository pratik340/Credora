'use server';

import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaDataRightsDb } from '@/lib/data-rights/data-db';
import { deleteAllMyData } from '@/lib/data-rights/service';
import { deleteDataSchema } from '@/schemas/data-rights';

/**
 * Delete-my-data server action. Thin shell: session → Zod boundary →
 * service. The user id is derived from the authenticated server session —
 * never accepted from the client — so only the signed-in principal's own
 * records are ever deleted.
 */
export async function deleteMyDataAction(
  input: unknown,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const parsed = deleteDataSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Enter your password to confirm.' };

  const session = await getServerSession(authOptions);
  const userId = session?.user.id ?? null;
  if (!userId) return { ok: false, error: 'Please sign in first.' };

  const result = await deleteAllMyData(new PrismaDataRightsDb(prisma), {
    userId,
    password: parsed.data.password,
  });
  if (!result.ok) {
    return {
      ok: false,
      error:
        result.error.code === 'INVALID_CREDENTIALS'
          ? 'Incorrect password. Nothing was deleted — your account and data are unchanged.'
          : 'Something went wrong. Nothing was deleted — please try again.',
    };
  }
  return {
    ok: true,
    message:
      'All of your data has been permanently deleted. You will be signed out shortly.',
  };
}
