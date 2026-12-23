import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaAuthDb } from '../auth-db';
import { generateRawToken, hashToken } from '../tokens';

/**
 * PostgreSQL integration tests (Pavan re-review fix 3). The in-memory fake
 * cannot prove real transaction semantics; these run the REAL PrismaAuthDb
 * against a real PostgreSQL database and are skipped unless
 * TEST_DATABASE_URL is set — the plain unit suite never touches a database.
 *
 * Covered here, per the review request:
 * - concurrent consumption of one verification token yields exactly one success
 * - concurrent consumption of one reset token yields exactly one success
 * - a failure after token consumption but before the user update rolls back
 *   the entire transaction
 * - after the rollback the token remains usable and user state is unchanged
 * - concurrent rotations of one user's verification tokens serialize on the
 *   user-row lock: exactly one unconsumed EMAIL_VERIFY token survives
 * - rotation for a missing user persists nothing and does not throw
 * - lazy purge (P5-H): issuance and EMAIL_VERIFY consumption reclaim the
 *   user's consumed/expired rows in the same transaction — live rows and
 *   other users' rows survive, a forced failure rolls the purge back, and a
 *   token expiring exactly now is neither consumable nor purged. Reset
 *   consumption deliberately does NOT purge: replayed redemptions are keyed
 *   by the consumed token's owner for the per-account rate limit.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const database = TEST_DATABASE_URL ? describe : describe.skip;

// Construct without connecting; when TEST_DATABASE_URL is absent the suite is
// skipped and the client never dials a database. Prisma 7 requires an adapter
// at construction — pass the CI's build-time placeholder when skipping so the
// constructor validates without connecting.
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      TEST_DATABASE_URL ??
      'postgresql://placeholder:placeholder@localhost:5432/placeholder',
  }),
});

database('PostgreSQL integration — atomic auth transactions', () => {
  const now = new Date('2026-12-19T10:00:00Z');
  const expires = new Date(now.getTime() + 60 * 60_000);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Child-first cleanup between tests. The plan integration suite shares
    // this database and creates profile/account/payment rows — all users'
    // rows are cleared, so nothing may reference a user before deletion.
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

  async function createUser(email: string, passwordHash = 'seed-hash') {
    return prisma.user.create({ data: { email, passwordHash }, select: { id: true, email: true } });
  }

  async function createToken(userId: string, purpose: 'EMAIL_VERIFY' | 'PASSWORD_RESET') {
    const raw = generateRawToken();
    const tokenHash = hashToken(raw);
    await prisma.authToken.create({
      data: { userId, tokenHash, purpose, expiresAt: expires },
    });
    return { raw, tokenHash };
  }

  it('concurrent consumption of one verification token yields exactly one success', async () => {
    const user = await createUser('race-verify@credora-test.example');
    const { tokenHash } = await createToken(user.id, 'EMAIL_VERIFY');
    const db = new PrismaAuthDb(prisma);

    const [a, b] = await Promise.all([
      db.verifyEmailAtomically({ tokenHash, now }),
      db.verifyEmailAtomically({ tokenHash, now }),
    ]);

    const winners = [a, b].filter((result) => result !== null);
    expect(winners).toHaveLength(1); // exactly one transaction won
    const row = await prisma.authToken.findUnique({ where: { tokenHash } });
    expect(row?.consumedAt).not.toBeNull(); // consumed exactly once
    const refreshed = await prisma.user.findUnique({ where: { id: user.id } });
    expect(refreshed?.emailVerifiedAt).not.toBeNull();
  });

  it('concurrent consumption of one reset token yields exactly one success', async () => {
    const user = await createUser('race-reset@credora-test.example');
    const { tokenHash } = await createToken(user.id, 'PASSWORD_RESET');
    const db = new PrismaAuthDb(prisma);

    const [a, b] = await Promise.all([
      db.resetPasswordAtomically({ tokenHash, passwordHash: 'hash-from-a', now }),
      db.resetPasswordAtomically({ tokenHash, passwordHash: 'hash-from-b', now }),
    ]);

    // Exactly one of the two racing transactions wins — and PostgreSQL may
    // legitimately let EITHER win, so the expected hash is DERIVED from the
    // winning result rather than pinned to one call.
    const winners = [a, b].filter((result) => result !== null);
    expect(winners).toHaveLength(1); // exactly one transaction won
    const winningHash = a !== null ? 'hash-from-a' : 'hash-from-b';
    const refreshed = await prisma.user.findUnique({ where: { id: user.id } });
    expect(refreshed?.passwordHash).toBe(winningHash); // the winner's write only
    expect(refreshed?.sessionVersion).toBe(1); // bumped exactly once
  });

  it('a failure after token consumption but before the user update rolls back the ENTIRE verification transaction', async () => {
    const user = await createUser('rollback-verify@credora-test.example');
    const { tokenHash } = await createToken(user.id, 'EMAIL_VERIFY');
    const failing = new PrismaAuthDb(prisma, 'beforeUserUpdate'); // test seam

    await expect(
      failing.verifyEmailAtomically({ tokenHash, now }),
    ).rejects.toThrow('injected mid-transaction failure');

    // The consumption rolled back WITH the failed transaction...
    const row = await prisma.authToken.findUnique({ where: { tokenHash } });
    expect(row?.consumedAt).toBeNull();
    // ...and user state is unchanged.
    const refreshed = await prisma.user.findUnique({ where: { id: user.id } });
    expect(refreshed?.emailVerifiedAt).toBeNull();

    // After the rollback the token remains fully usable.
    const retry = await new PrismaAuthDb(prisma).verifyEmailAtomically({ tokenHash, now });
    expect(retry).toEqual({ userId: user.id });
    const consumed = await prisma.authToken.findUnique({ where: { tokenHash } });
    expect(consumed?.consumedAt).not.toBeNull();
  });

  it('a failure after token consumption but before the user update rolls back the ENTIRE reset transaction', async () => {
    const user = await createUser('rollback-reset@credora-test.example', 'original-hash');
    const { tokenHash, raw } = await createToken(user.id, 'PASSWORD_RESET');
    const sibling = await createToken(user.id, 'PASSWORD_RESET'); // another outstanding token
    const failing = new PrismaAuthDb(prisma, 'beforeUserUpdate'); // test seam

    await expect(
      failing.resetPasswordAtomically({ tokenHash, passwordHash: 'never-applied', now }),
    ).rejects.toThrow('injected mid-transaction failure');

    // NOTHING applied: token unconsumed, sibling unconsumed, hash and
    // session version untouched.
    const tokenRow = await prisma.authToken.findUnique({ where: { tokenHash } });
    expect(tokenRow?.consumedAt).toBeNull();
    const siblingRow = await prisma.authToken.findUnique({ where: { tokenHash: sibling.tokenHash } });
    expect(siblingRow?.consumedAt).toBeNull();
    const refreshed = await prisma.user.findUnique({ where: { id: user.id } });
    expect(refreshed?.passwordHash).toBe('original-hash');
    expect(refreshed?.sessionVersion).toBe(0);

    // After the rollback the token remains fully usable, and the successful
    // reset invalidates the sibling in the same pass.
    const retry = await new PrismaAuthDb(prisma).resetPasswordAtomically({
      tokenHash,
      passwordHash: 'now-applied',
      now,
    });
    expect(retry).toEqual({ userId: user.id });
    const afterSibling = await prisma.authToken.findUnique({ where: { tokenHash: sibling.tokenHash } });
    expect(afterSibling?.consumedAt).not.toBeNull();
    expect(hashToken(raw)).toBe(tokenHash); // sanity: the retried token is the same one
  });

  it('rotateVerificationToken consumes every outstanding verify token and creates the fresh one atomically', async () => {
    const user = await createUser('rotate-verify@credora-test.example');
    const first = await createToken(user.id, 'EMAIL_VERIFY');
    const second = await createToken(user.id, 'EMAIL_VERIFY'); // another outstanding link
    const db = new PrismaAuthDb(prisma);

    const freshRaw = generateRawToken();
    await db.rotateVerificationToken({
      userId: user.id,
      tokenHash: hashToken(freshRaw),
      expiresAt: new Date(now.getTime() + 24 * 60 * 60_000),
      now,
    });

    // Both old links died with the rotation — consumed AND reclaimed by the
    // lazy purge in the same transaction (P5-H), so their rows are gone.
    for (const old of [first, second]) {
      expect(await prisma.authToken.findUnique({ where: { tokenHash: old.tokenHash } })).toBeNull();
      expect(
        await db.verifyEmailAtomically({ tokenHash: old.tokenHash, now }),
      ).toBeNull();
    }
    // ...and the fresh one verifies exactly once.
    const freshRow = await prisma.authToken.findUnique({ where: { tokenHash: hashToken(freshRaw) } });
    expect(freshRow?.consumedAt).toBeNull();
    expect(await db.verifyEmailAtomically({ tokenHash: hashToken(freshRaw), now })).toEqual({ userId: user.id });
    expect(await db.verifyEmailAtomically({ tokenHash: hashToken(freshRaw), now })).toBeNull();
  });

  it('concurrent rotations for one user serialize: exactly ONE unconsumed EMAIL_VERIFY token survives', async () => {
    const user = await createUser('race-rotate@credora-test.example');
    const prior = await createToken(user.id, 'EMAIL_VERIFY'); // issued before both rotations
    const db = new PrismaAuthDb(prisma);

    const rawA = generateRawToken();
    const rawB = generateRawToken();
    // Both rotations target the SAME user and run concurrently — the user-row
    // lock must serialize the consume/insert pairs; the invariant must hold
    // regardless of which transaction commits first.
    await Promise.all([
      db.rotateVerificationToken({
        userId: user.id,
        tokenHash: hashToken(rawA),
        expiresAt: new Date(now.getTime() + 24 * 60 * 60_000),
        now,
      }),
      db.rotateVerificationToken({
        userId: user.id,
        tokenHash: hashToken(rawB),
        expiresAt: new Date(now.getTime() + 24 * 60 * 60_000),
        now,
      }),
    ]);

    const rows = await prisma.authToken.findMany({
      where: { userId: user.id, purpose: 'EMAIL_VERIFY' },
    });
    // The loser's token was consumed and purged with it; the pre-rotation
    // token's consumed row was reclaimed too. Exactly ONE row survives — the
    // winner's — and it is one of the two just-issued tokens, never prior.
    expect(rows).toHaveLength(1);
    const survivor = rows[0];
    if (!survivor) throw new Error('unreachable: asserted above');
    expect([hashToken(rawA), hashToken(rawB)]).toContain(survivor.tokenHash);
    expect(await prisma.authToken.findUnique({ where: { tokenHash: prior.tokenHash } })).toBeNull();
  });

  it('rotateVerificationToken for a MISSING user persists nothing and does not throw', async () => {
    const db = new PrismaAuthDb(prisma);
    const ghostRaw = generateRawToken();
    await expect(
      db.rotateVerificationToken({
        userId: 'no-such-user-id',
        tokenHash: hashToken(ghostRaw),
        expiresAt: new Date(now.getTime() + 24 * 60 * 60_000),
        now,
      }),
    ).resolves.toBeUndefined();
    const rows = await prisma.authToken.findMany({ where: { tokenHash: hashToken(ghostRaw) } });
    expect(rows).toHaveLength(0); // enumeration-safe: no leak, no row
  });

  describe('lazy purge (P5-H) — stale rows reclaimed in-transaction', () => {
    it('issuing a new token purges the user\'s consumed and expired tokens but never their live ones', async () => {
      const user = await createUser('purge-issue@credora-test.example');
      const live = await createToken(user.id, 'PASSWORD_RESET');
      // Stale rows: one consumed, one already expired.
      await prisma.authToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(generateRawToken()),
          purpose: 'PASSWORD_RESET',
          expiresAt: expires,
          consumedAt: now,
        },
      });
      await prisma.authToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(generateRawToken()),
          purpose: 'PASSWORD_RESET',
          expiresAt: new Date(now.getTime() - 1),
        },
      });
      const db = new PrismaAuthDb(prisma);

      const freshRaw = generateRawToken();
      await db.createToken({
        userId: user.id,
        tokenHash: hashToken(freshRaw),
        purpose: 'PASSWORD_RESET',
        expiresAt: expires,
        now,
      });

      const remaining = await prisma.authToken.findMany({
        where: { userId: user.id, purpose: 'PASSWORD_RESET' },
      });
      expect(remaining.map((r) => r.tokenHash).sort()).toEqual(
        [live.tokenHash, hashToken(freshRaw)].sort(),
      );
      expect(remaining.find((r) => r.tokenHash === live.tokenHash)?.consumedAt).toBeNull();
    });

    it('the purge never touches other users\' tokens', async () => {
      const user = await createUser('purge-isolation@credora-test.example');
      const other = await createUser('purge-other@credora-test.example');
      const otherLive = await createToken(other.id, 'PASSWORD_RESET');
      await prisma.authToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(generateRawToken()),
          purpose: 'PASSWORD_RESET',
          expiresAt: expires,
          consumedAt: now,
        },
      });
      const db = new PrismaAuthDb(prisma);

      await db.createToken({
        userId: user.id,
        tokenHash: hashToken(generateRawToken()),
        purpose: 'PASSWORD_RESET',
        expiresAt: expires,
        now,
      });

      const otherRows = await prisma.authToken.findMany({ where: { userId: other.id } });
      expect(otherRows).toHaveLength(1);
      expect(otherRows[0]?.tokenHash).toBe(otherLive.tokenHash);
    });

    it('a forced failure after consumption rolls the purge back with it — the token stays consumable', async () => {
      const user = await createUser('purge-rollback@credora-test.example');
      const { tokenHash } = await createToken(user.id, 'EMAIL_VERIFY');
      const failing = new PrismaAuthDb(prisma, 'beforeUserUpdate'); // test seam

      await expect(
        failing.verifyEmailAtomically({ tokenHash, now }),
      ).rejects.toThrow('injected mid-transaction failure');

      // Consumption AND purge both rolled back: the row is untouched.
      const row = await prisma.authToken.findUnique({ where: { tokenHash } });
      expect(row?.consumedAt).toBeNull();
      expect(await new PrismaAuthDb(prisma).verifyEmailAtomically({ tokenHash, now })).toEqual({
        userId: user.id,
      });
    });

    it('expiry boundary: a token expiring exactly now is neither consumable nor purged', async () => {
      const user = await createUser('purge-boundary@credora-test.example');
      const boundaryHash = hashToken(generateRawToken());
      await prisma.authToken.create({
        data: { userId: user.id, tokenHash: boundaryHash, purpose: 'EMAIL_VERIFY', expiresAt: now },
      });
      const db = new PrismaAuthDb(prisma);

      // Existing semantics: the expiry check is strictly greater-than — not consumable.
      expect(await db.verifyEmailAtomically({ tokenHash: boundaryHash, now })).toBeNull();
      // The purge predicate is strictly less-than — issuance does not reclaim it either.
      await db.createToken({
        userId: user.id,
        tokenHash: hashToken(generateRawToken()),
        purpose: 'EMAIL_VERIFY',
        expiresAt: new Date(now.getTime() + 60_000),
        now,
      });
      const rows = await prisma.authToken.findMany({
        where: { userId: user.id, purpose: 'EMAIL_VERIFY' },
      });
      expect(rows.map((r) => r.tokenHash)).toContain(boundaryHash);
    });
  });
});
