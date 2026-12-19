import type { AuthCtx } from './service';
import { PrismaAuthDb } from './auth-db';
import { ConsoleMailSender } from '../mail/mail-sender';
import { RateLimiter, authRateLimitConfig } from './rate-limit';
import { prisma } from '../db';

/**
 * Production wiring for the auth flows: real Prisma persistence, the dev
 * console mail adapter (a real vendor swaps in here, behind MailSender),
 * and the process-local rate limiter. One shared limiter instance so its
 * sliding windows persist across requests in this server process.
 */
const sharedLimiter = new RateLimiter(authRateLimitConfig);

export function defaultAuthCtx(): AuthCtx {
  return {
    db: new PrismaAuthDb(prisma),
    mailer: new ConsoleMailSender(),
    limiter: sharedLimiter,
    origin: process.env.NEXTAUTH_URL ?? 'http://localhost:3000',
    now: new Date(),
  };
}
