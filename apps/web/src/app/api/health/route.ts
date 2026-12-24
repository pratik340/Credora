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
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    // Initiation sits inside the try so a synchronous throw (broken client,
    // bad tag evaluation) becomes the 503 path, not an unhandled 500.
    const probe = prisma.$queryRaw`SELECT 1`;
    // The probe can reject after the timeout already won the race; this
    // no-op catch keeps that late rejection from surfacing as unhandled
    // without changing the outcome the handler observes.
    probe.catch(() => {});
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('health probe timed out')), PROBE_TIMEOUT_MS);
    });

    await Promise.race([probe, timeout]);
    return Response.json({ status: 'ok' }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json(
      { status: 'unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    // A settled probe must not leave a live timer behind — clearing an
    // already-fired timer is a harmless no-op, so this is safe on all paths.
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}
