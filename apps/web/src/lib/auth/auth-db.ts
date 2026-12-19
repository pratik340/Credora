import type { AuthTokenPurpose, PrismaClient } from '@prisma/client';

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
  }): Promise<void>;

  /**
   * Atomic single-use consumption (blueprint rev 3): the equivalent of
   * UPDATE ... SET consumedAt = now WHERE tokenHash = ? AND purpose = ?
   *   AND consumedAt IS NULL AND expiresAt > now
   * with a rowcount check — a second use of the same token fails atomically.
   * Returns the consumed token, or null when zero rows matched.
   */
  consumeToken(input: {
    tokenHash: string;
    purpose: AuthTokenPurpose;
    now: Date;
  }): Promise<{ id: string; userId: string } | null>;

  /** Invalidate any other unconsumed tokens of the same purpose for the user. */
  invalidateOtherTokens(input: {
    userId: string;
    purpose: AuthTokenPurpose;
    exceptTokenHash: string;
    now: Date;
  }): Promise<void>;

  setUserPasswordAndVerify(input: {
    userId: string;
    passwordHash: string;
    verifiedAt: Date;
  }): Promise<void>;

  markEmailVerified(input: { userId: string; verifiedAt: Date }): Promise<void>;

  /** Latest consumed PASSWORD_RESET token time, for JWT-session staleness. */
  lastPasswordResetAt(userId: string): Promise<Date | null>;
}

export class PrismaAuthDb implements AuthDb {
  constructor(private readonly prisma: PrismaClient) {}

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
  }): Promise<void> {
    await this.prisma.authToken.create({ data: input });
  }

  async consumeToken(input: { tokenHash: string; purpose: AuthTokenPurpose; now: Date }) {
    const rows = await this.prisma.authToken.updateMany({
      where: {
        tokenHash: input.tokenHash,
        purpose: input.purpose,
        consumedAt: null,
        expiresAt: { gt: input.now },
      },
      data: { consumedAt: input.now },
    });
    if (rows.count === 0) return null; // rowcount check — second use fails atomically
    const token = await this.prisma.authToken.findUnique({
      where: { tokenHash: input.tokenHash },
      select: { id: true, userId: true },
    });
    return token;
  }

  async invalidateOtherTokens(input: {
    userId: string;
    purpose: AuthTokenPurpose;
    exceptTokenHash: string;
    now: Date;
  }): Promise<void> {
    await this.prisma.authToken.updateMany({
      where: {
        userId: input.userId,
        purpose: input.purpose,
        consumedAt: null,
        tokenHash: { not: input.exceptTokenHash },
      },
      data: { consumedAt: input.now },
    });
  }

  async setUserPasswordAndVerify(input: {
    userId: string;
    passwordHash: string;
    verifiedAt: Date;
  }): Promise<void> {
    await this.prisma.user.update({
      where: { id: input.userId },
      data: { passwordHash: input.passwordHash, emailVerifiedAt: input.verifiedAt },
    });
  }

  async markEmailVerified(input: { userId: string; verifiedAt: Date }): Promise<void> {
    await this.prisma.user.update({
      where: { id: input.userId },
      data: { emailVerifiedAt: input.verifiedAt },
    });
  }

  async lastPasswordResetAt(userId: string): Promise<Date | null> {
    const latest = await this.prisma.authToken.findFirst({
      where: { userId, purpose: 'PASSWORD_RESET', consumedAt: { not: null } },
      orderBy: { consumedAt: 'desc' },
      select: { consumedAt: true },
    });
    return latest?.consumedAt ?? null;
  }
}
