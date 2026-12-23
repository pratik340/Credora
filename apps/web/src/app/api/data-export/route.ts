import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaDataRightsDb } from '@/lib/data-rights/data-db';
import { buildDataExport } from '@/lib/data-rights/export-shape';

/**
 * GET /api/data-export — the DPDP access right: a structured JSON download
 * of exactly the authenticated user's own records (profiles, accounts,
 * payments, enquiries, plans, snapshots, report checks). Identity comes
 * from the server session only; a signed-out caller gets 401 and no data.
 */
export async function GET(): Promise<Response> {
  const session = await getServerSession(authOptions);
  const userId = session?.user.id ?? null;
  if (!userId) {
    return Response.json({ error: 'Please sign in to download your data.' }, { status: 401 });
  }

  const user = await new PrismaDataRightsDb(prisma).exportUserData(userId);
  if (!user) {
    // Session for a user that no longer exists (e.g. deleted) — signed-out.
    return Response.json({ error: 'Please sign in to download your data.' }, { status: 401 });
  }

  const body = JSON.stringify(buildDataExport(user, new Date()));
  const today = new Date().toISOString().slice(0, 10);
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="credora-data-export-${today}.json"`,
      'Cache-Control': 'no-store',
    },
  });
}
