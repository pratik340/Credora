import type { AuthDb } from './auth-db';

/**
 * Password resets must invalidate pre-reset sessions (blueprint rev 3).
 * With JWT sessions we detect staleness at the session callback: a token
 * issued BEFORE the user's last consumed password reset is treated as
 * signed out — no extra schema surface, no token blacklist table.
 */

export function isSessionStalePure(issuedAtSec: number, lastResetAt: Date | null): boolean {
  if (lastResetAt === null) return false;
  return issuedAtSec < Math.floor(lastResetAt.getTime() / 1000);
}

export async function isSessionStale(issuedAtSec: number, email: unknown): Promise<boolean> {
  if (typeof email !== 'string') return false;
  const { prisma } = await import('../db');
  const db: AuthDb = new (await import('./auth-db')).PrismaAuthDb(prisma);
  const user = await db.findUserByEmail(email);
  if (!user) return false;
  const lastResetAt = await db.lastPasswordResetAt(user.id);
  return isSessionStalePure(issuedAtSec, lastResetAt);
}
