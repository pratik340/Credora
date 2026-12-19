import type { AuthDb } from './auth-db';

/**
 * Password resets must invalidate pre-reset sessions (blueprint rev 3,
 * review fix 4). Version-based, not timestamp-based: the user's
 * `sessionVersion` is bumped inside the reset transaction, and a JWT
 * session is valid only while the version it was issued with matches.
 * Unlike second-granularity timestamps this has no same-second edge — a
 * reset and a sign-in within the same second still produce different
 * versions, so invalidation is exact.
 */

/** Null token version (legacy/pre-feature token) counts as stale. */
export function isSessionStalePure(
  tokenSessionVersion: unknown,
  currentSessionVersion: number | null,
): boolean {
  if (currentSessionVersion === null) return true; // user gone — no live session
  if (typeof tokenSessionVersion !== 'number') return true; // token predates versioning
  return tokenSessionVersion !== currentSessionVersion;
}

export async function isSessionStale(
  tokenSub: string | undefined,
  tokenSessionVersion: unknown,
): Promise<boolean> {
  if (typeof tokenSub !== 'string') return true;
  const { prisma } = await import('../db');
  const db: AuthDb = new (await import('./auth-db')).PrismaAuthDb(prisma);
  const current = await db.getSessionVersion(tokenSub);
  return isSessionStalePure(tokenSessionVersion, current);
}
