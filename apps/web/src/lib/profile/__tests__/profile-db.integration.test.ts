import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaProfileStore } from '../profile-db';

/**
 * PostgreSQL integration tests (P5-J). The in-memory fake cannot prove real
 * transactional rollback; these run the REAL PrismaProfileStore against a
 * real PostgreSQL database and are skipped unless TEST_DATABASE_URL is set —
 * the plain unit suite never touches a database.
 *
 * Covered here, per the slice brief:
 * - profile creation demotes the previous current profile and promotes the
 *   new one atomically (exactly one current profile per user)
 * - a failure INSIDE the transaction (after the demote, before the create)
 *   rolls back the whole thing: the previous current profile stays current
 *   and no partial row exists
 * - another user's profiles are never touched by a creation
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const database = TEST_DATABASE_URL ? describe : describe.skip;

// Prisma 7 requires an adapter at construction — pass the CI's build-time
// placeholder when TEST_DATABASE_URL is absent so the constructor validates
// while the suite stays skipped and never connects.
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      TEST_DATABASE_URL ??
      'postgresql://placeholder:placeholder@localhost:5432/placeholder',
  }),
});

database('PostgreSQL integration — atomic profile creation', () => {
  const store = new PrismaProfileStore(prisma);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Child-first cleanup between tests. The auth and plan integration
    // suites share this database — nothing may reference a user before
    // deletion.
    await prisma.actionItem.deleteMany({});
    await prisma.actionPlan.deleteMany({});
    await prisma.profileSnapshot.deleteMany({});
    await prisma.reportCheck.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.account.deleteMany({});
    await prisma.creditProfile.deleteMany({});
    await prisma.authToken.deleteMany({});
    await prisma.user.deleteMany({});
  });

  async function createUser(tag: string): Promise<{ id: string; email: string }> {
    const email = `profile-creation-${tag}-${Date.now()}-${Math.random()}@credora-test.example`;
    const user = await prisma.user.create({ data: { email, passwordHash: 'seed-hash' } });
    return { id: user.id, email };
  }

  async function seedCurrentProfile(
    userId: string,
    score: number,
    monthlyIncomePaise: bigint,
  ): Promise<string> {
    const profile = await prisma.creditProfile.create({
      data: { userId, source: 'USER_ENTERED', isCurrent: true, score, scoreBand: 'GOOD', monthlyIncomePaise },
    });
    return profile.id;
  }

  async function profilesOf(userId: string) {
    return prisma.creditProfile.findMany({ where: { userId } });
  }

  it('demotes the previous current profile and creates the new one current — exactly one current profile per user', async () => {
    const user = await createUser('happy');
    const previousId = await seedCurrentProfile(user.id, 650, 400_000n);

    const newId = await store.createProfile(user.id, {
      score: 720,
      isThinFile: false,
      monthlyIncomePaise: 750_000n,
    });

    const profiles = await profilesOf(user.id);
    expect(profiles).toHaveLength(2); // earlier profile kept as history
    const current = profiles.filter((p) => p.isCurrent);
    expect(current).toHaveLength(1); // exactly one live profile
    expect(current[0]!.id).toBe(newId);
    expect(current[0]!.id).not.toBe(previousId);
    // Exact semantics preserved: USER_ENTERED source, user-entered score with
    // its band, and monthly income as BigInt paise (asserted via base-10
    // string, never a JSON number).
    expect(current[0]!.source).toBe('USER_ENTERED');
    expect(current[0]!.score).toBe(720);
    expect(current[0]!.scoreBand).toBe('GOOD');
    expect(current[0]!.isThinFile).toBe(false);
    expect(String(current[0]!.monthlyIncomePaise)).toBe('750000');
    // The previous profile is demoted, not deleted.
    const previous = profiles.find((p) => p.id === previousId)!;
    expect(previous.isCurrent).toBe(false);
    expect(String(previous.monthlyIncomePaise)).toBe('400000');
  });

  it('a failure after the demote but before the create rolls back the ENTIRE transaction', async () => {
    const user = await createUser('rollback');
    const previousId = await seedCurrentProfile(user.id, 650, 400_000n);
    const failing = new PrismaProfileStore(prisma, 'beforeCreate'); // test seam

    await expect(
      failing.createProfile(user.id, { score: 720, isThinFile: false, monthlyIncomePaise: 750_000n }),
    ).rejects.toThrow('injected mid-transaction failure');

    // NOTHING applied: no partial row, and the previous current profile is
    // STILL current — this is the pre-P5-J failure mode (two separate awaits
    // left the user with no current profile when the create failed).
    const profiles = await profilesOf(user.id);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]!.id).toBe(previousId);
    expect(profiles[0]!.isCurrent).toBe(true);
    expect(String(profiles[0]!.monthlyIncomePaise)).toBe('400000');
  });

  it("creating a profile for one user never touches another user's profiles", async () => {
    const userA = await createUser('owner');
    const userB = await createUser('bystander');
    const bProfileId = await seedCurrentProfile(userB.id, 610, 300_000n);

    await store.createProfile(userA.id, { score: null, isThinFile: true, monthlyIncomePaise: null });

    // User A got exactly one current (new-to-credit: null score and income).
    const aProfiles = await profilesOf(userA.id);
    expect(aProfiles).toHaveLength(1);
    expect(aProfiles[0]!.isCurrent).toBe(true);
    expect(aProfiles[0]!.source).toBe('USER_ENTERED');
    expect(aProfiles[0]!.score).toBeNull();
    expect(aProfiles[0]!.scoreBand).toBeNull();
    expect(aProfiles[0]!.isThinFile).toBe(true);
    expect(aProfiles[0]!.monthlyIncomePaise).toBeNull();
    // User B is untouched: still current, same income, no demote leaked in.
    const bProfiles = await profilesOf(userB.id);
    expect(bProfiles).toHaveLength(1);
    expect(bProfiles[0]!.id).toBe(bProfileId);
    expect(bProfiles[0]!.isCurrent).toBe(true);
    expect(bProfiles[0]!.score).toBe(610);
    expect(String(bProfiles[0]!.monthlyIncomePaise)).toBe('300000');
  });
});
