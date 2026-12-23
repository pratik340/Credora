import { prisma } from '@/lib/db';

/**
 * GET /api/health — unauthenticated liveness probe for deploy platforms,
 * load balancers, and CI smoke jobs. Probes DB connectivity with a Prisma
 * `SELECT 1` raced against a short timeout so a hung pool cannot hang a
 * probe. The response carries status only — never the caught error, its
 * message, or any DB/env detail.
 */
export const dynamic = 'force-dynamic';

const PROBE_TIMEOUT_MS = 2_000;

export async function GET(): Promise<Response> {
  const probe = prisma.$queryRaw`SELECT 1`;
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error('health probe timed out')), PROBE_TIMEOUT_MS);
  });

  try {
    await Promise.race([probe, timeout]);
    return Response.json({ status: 'ok' }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json(
      { status: 'unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
