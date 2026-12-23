/**
 * Demo seed — clearly-labeled DEMO data only.
 * Blueprint firewall: this seeder can ONLY create profiles with
 * source: DEMO. A lint-level test asserts this file never writes
 * USER_ENTERED.
 *
 * The demo profile content itself lands in P2 (dashboard/profile entry).
 * Phase 0 ships the guarded skeleton so `prisma:seed` exists and is safe.
 */
import { PrismaClient, ProfileSource } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

// Prisma 7: connections go through the pg driver adapter, URL from DATABASE_URL.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main(): Promise<void> {
  const demoEmail = 'demo@credora.example';
  const existing = await prisma.user.findUnique({ where: { email: demoEmail } });
  if (existing) {
    console.log('Demo seed already present — skipping.');
    return;
  }

  await prisma.user.create({
    data: {
      email: demoEmail,
      passwordHash: 'DEMO-NO-LOGIN', // demo identity is not a login
      profiles: {
        create: {
          // The firewall: every seeded profile is DEMO, forever.
          source: ProfileSource.DEMO,
          isCurrent: true,
          score: null,
          isThinFile: false,
        },
      },
    },
  });
  console.log('Seeded a labeled DEMO profile (no real user data).');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
