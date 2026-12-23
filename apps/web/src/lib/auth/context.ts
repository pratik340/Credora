import type { AuthCtx } from './service';
import { PrismaAuthDb } from './auth-db';
import { mailSenderFromEnv } from '../mail/mail-provider';
import { RateLimiter, authRateLimitConfig } from './rate-limit';
import { prisma } from '../db';

/**
 * Production wiring for the auth flows: real Prisma persistence, the
 * environment-selected mail adapter (console adapter in development, a real
 * vendor behind MailSender otherwise — see mail-provider.ts), and the
 * process-local rate limiter. One shared limiter instance so its
 * sliding windows persist across requests in this server process.
 */
const sharedLimiter = new RateLimiter(authRateLimitConfig);

export function defaultAuthCtx(): AuthCtx {
  return {
    db: new PrismaAuthDb(prisma),
    mailer: mailSenderFromEnv(process.env),
    limiter: sharedLimiter,
    origin: process.env.NEXTAUTH_URL ?? 'http://localhost:3000',
    now: new Date(),
  };
}
