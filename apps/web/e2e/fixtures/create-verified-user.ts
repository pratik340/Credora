/**
 * E2E fixture — creates ONE verified test user in the DISPOSABLE local
 * database (DATABASE_URL must point at it; CI and local runs each use a
 * throwaway postgres, never anything shared). This is the "seed + test
 * user" path the smoke brief allows: sign-in via the real UI requires a
 * verified email, and raw email tokens are stored only as SHA-256 hashes,
 * so there is no honest way to verify a UI-registered user against a
 * production server. The production mail adapter must never be contacted
 * from tests, and the dev-only console adapter cannot serve this either —
 * webpack dev needs eval, which the app's strict CSP forbids, so the e2e
 * server runs the real production build instead. Idempotent: upsert by
 * email, so repeat runs against the same disposable DB just work.
 */
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { hashPassword } from '../../src/lib/auth/password';

const EMAIL = 'e2e-smoke@credora.test';
const PASSWORD = 'Smoke-Test-1';

async function main(): Promise<void> {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  const passwordHash = await hashPassword(PASSWORD);
  await prisma.user.upsert({
    where: { email: EMAIL },
    update: { passwordHash, emailVerifiedAt: new Date() },
    create: { email: EMAIL, passwordHash, emailVerifiedAt: new Date() },
  });
  console.log(`E2E user ready: ${EMAIL}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
