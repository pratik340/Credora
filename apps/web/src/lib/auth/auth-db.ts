import type { AuthTokenPurpose, PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';

/**
 * Lazy purge of one user's stale tokens (P5-H): rows that are consumed or
 * already expired have no remaining use — a consumed token fails single-use
 * validation and an expired one fails the expiry check — so they are deleted
 * opportunistically inside existing write transactions. Bounded and
 * index-friendly: always scoped to one userId + purpose (the @@index([userId,
 * purpose]) prefix). Lazy only — no background jobs; rows for users who never
 * transact again are reclaimed by no one, which is the accepted trade.
 */
async function purgeStaleTokens(
  tx: Prisma.TransactionClient,
  userId: string,
  purpose: AuthTokenPurpose,
  now: Date,
): Promise<void> {
  await tx.authToken.deleteMany({
    where: {
      userId,
      purpose,
      OR: [{ consumedAt: { not: null } }, { expiresAt: { lt: now } }],
    },
  });
}

/**
 * The narrow slice of persistence the auth flows need. Application-owned
 * logic depends on this interface, never on PrismaClient directly — flows
 * are testable against an in-memory fake, and Prisma stays at the edge.
 */
export interface AuthDb {
  findUserByEmail(
    email: string,
  ): Promise<{ id: string; email: string; passwordHash: string; emailVerifiedAt: Date | null } | null>;

  createUser(input: { email: string; passwordHash: string }): Promise<{ id: string; email: string }>;

  recordConsent(userId: string, kinds: string[], now: Date): Promise<void>;

  createToken(input: {
    userId: string;
    tokenHash: string;
    purpose: AuthTokenPurpose;
    expiresAt: Date;
    /** Current time — issuance lazily purges the user's stale tokens in the same transaction. */
    now: Date;
  }): Promise<void>;

  /**
   * Atomic verification-token rotation (review fix: failed-delivery
   * recovery): consume every outstanding EMAIL_VERIFY token for the user
   * AND create the fresh one in ONE transaction — either both apply or
   * neither does. Old links die the moment the new mail goes out, so a
   * stale link can never verify after a re-issued one exists.
   */
  rotateVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<void>;

  /** Owner of a token row by hash, or null. Read-only — used for rate-limit keying. */
  findTokenOwner(tokenHash: string): Promise<{ userId: string; email: string } | null>;

  /**
   * Atomic email verification (review fix 1): consume the EMAIL_VERIFY token
   * AND mark the user's email verified in ONE transaction — both apply or
   * neither does. Returns the userId, or null when the token is unknown,
   * expired, or already consumed (zero rows matched).
   */
  verifyEmailAtomically(input: { tokenHash: string; now: Date }): Promise<{ userId: string } | null>;

  /**
   * Atomic password reset (review fix 2): consume the PASSWORD_RESET token,
   * set the new password hash, bump the user's sessionVersion (invalidating
   * pre-reset JWT sessions — review fix 4), and consume every other
   * outstanding PASSWORD_RESET token for that user — all in ONE transaction.
   * Returns the userId, or null when the token is unknown, expired, or
   * already consumed.
   */
  resetPasswordAtomically(input: {
    tokenHash: string;
    passwordHash: string;
    now: Date;
  }): Promise<{ userId: string } | null>;

  /** Current session version for the user, or null if the user is gone. */
  getSessionVersion(userId: string): Promise<number | null>;
}

export class PrismaAuthDb implements AuthDb {
  /**
   * Test-only failure seam (PostgreSQL integration tests): when set to
   * 'beforeUserUpdate', the next atomic operation throws INSIDE the
   * transaction — after the token consumption, before the user update —
   * proving the rollback on a real database. Production code never passes
   * this; the default null keeps every transaction intact.
   */
  constructor(
    private readonly prisma: PrismaClient,
    private readonly testFailInTx: 'beforeUserUpdate' | null = null,
  ) {}

  async findUserByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, passwordHash: true, emailVerifiedAt: true },
    });
  }

  async createUser(input: { email: string; passwordHash: string }) {
    return this.prisma.user.create({
      data: { email: input.email, passwordHash: input.passwordHash },
      select: { id: true, email: true },
    });
  }

  async recordConsent(userId: string, kinds: string[], now: Date): Promise<void> {
    await this.prisma.consentRecord.createMany({
      data: kinds.map((kind) => ({ userId, kind: kind as never, grantedAt: now })),
    });
  }

  async createToken(input: {
    userId: string;
    tokenHash: string;
    purpose: AuthTokenPurpose;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Issuance is the natural sweep point: the user is transacting anyway,
      // so their dead rows go out with the same commit that adds a live one.
      await purgeStaleTokens(tx, input.userId, input.purpose, input.now);
      await tx.authToken.create({
        data: {
          userId: input.userId,
          tokenHash: input.tokenHash,
          purpose: input.purpose,
          expiresAt: input.expiresAt,
        },
      });
    });
  }

  async rotateVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Per-user serialization (review fix): lock the user row FIRST, so two
      // concurrent rotations for the same address cannot interleave the
      // consume/insert pair under READ COMMITTED — each transaction either
      // sees the other's token or blocks until it commits. Parameterized
      // tagged-template SQL only; the userId never enters the query as text.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id = ${input.userId} FOR UPDATE`;
      if (locked.length === 0) return; // user vanished: nothing to rotate, nothing persisted
      // One transaction: every outstanding verify link dies as the fresh one
      // is created — both apply, or neither does. The rotation sweep also
      // reclaims this user's consumed/expired verify rows (P5-H lazy purge).
      await tx.authToken.updateMany({
        where: {
          userId: input.userId,
          purpose: 'EMAIL_VERIFY',
          consumedAt: null,
        },
        data: { consumedAt: input.now },
      });
      await purgeStaleTokens(tx, input.userId, 'EMAIL_VERIFY', input.now);
      await tx.authToken.create({
        data: {
          userId: input.userId,
          tokenHash: input.tokenHash,
          purpose: 'EMAIL_VERIFY',
          expiresAt: input.expiresAt,
        },
      });
    });
  }

  async findTokenOwner(tokenHash: string) {
    const token = await this.prisma.authToken.findUnique({
      where: { tokenHash },
      select: { userId: true, user: { select: { email: true } } },
    });
    return token ? { userId: token.userId, email: token.user.email } : null;
  }

  async verifyEmailAtomically(input: { tokenHash: string; now: Date }) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.authToken.updateMany({
        where: {
          tokenHash: input.tokenHash,
          purpose: 'EMAIL_VERIFY',
          consumedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { consumedAt: input.now },
      });
      if (rows.count === 0) return null; // rowcount check — second use fails atomically
      const token = await tx.authToken.findUnique({
        where: { tokenHash: input.tokenHash },
        select: { userId: true },
      });
      if (!token) return null;
      if (this.testFailInTx === 'beforeUserUpdate') {
        throw new Error('injected mid-transaction failure (test seam)');
      }
      // Same transaction: if this fails, the consumption above rolls back too.
      await tx.user.update({
        where: { id: token.userId },
        data: { emailVerifiedAt: input.now },
      });
      // Purge LAST: the findUnique above still needs this token's row.
      await purgeStaleTokens(tx, token.userId, 'EMAIL_VERIFY', input.now);
      return { userId: token.userId };
    });
  }

  async resetPasswordAtomically(input: { tokenHash: string; passwordHash: string; now: Date }) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.authToken.updateMany({
        where: {
          tokenHash: input.tokenHash,
          purpose: 'PASSWORD_RESET',
          consumedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { consumedAt: input.now },
      });
      if (rows.count === 0) return null; // rowcount check — second use fails atomically
      const token = await tx.authToken.findUnique({
        where: { tokenHash: input.tokenHash },
        select: { userId: true },
      });
      if (!token) return null;
      if (this.testFailInTx === 'beforeUserUpdate') {
        throw new Error('injected mid-transaction failure (test seam)');
      }
      // One transaction: new hash + session bump + invalidation of every other
      // outstanding reset token — all of it, or none of it.
      await tx.user.update({
        where: { id: token.userId },
        data: {
          passwordHash: input.passwordHash,
          emailVerifiedAt: input.now, // a successful reset proves email ownership
          sessionVersion: { increment: 1 },
        },
      });
      await tx.authToken.updateMany({
        where: {
          userId: token.userId,
          purpose: 'PASSWORD_RESET',
          consumedAt: null,
          tokenHash: { not: input.tokenHash },
        },
        data: { consumedAt: input.now },
      });
      // Deliberately NO lazy purge here (P5-H): resetPassword keys redemption
      // attempts by the token owner's account — including REPLAYED attempts
      // with already-consumed tokens — so consumed rows must survive until
      // the next issuance sweep reclaims them. Purging here would drop those
      // attempts into an unattributed per-token bucket, weakening the
      // per-account redemption cap.
      return { userId: token.userId };
    });
  }

  async getSessionVersion(userId: string): Promise<number | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { sessionVersion: true },
    });
    return user?.sessionVersion ?? null;
  }
}
