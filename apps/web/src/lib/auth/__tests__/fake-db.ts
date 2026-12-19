import type { AuthTokenPurpose } from '@prisma/client';
import type { AuthDb } from '../auth-db';

interface AuthTokenRow {
  id: string;
  userId: string;
  tokenHash: string;
  purpose: AuthTokenPurpose;
  expiresAt: Date;
  consumedAt: Date | null;
}

/**
 * In-memory AuthDb for flow tests. Mirrors the atomic semantics that matter:
 * consumeToken matches only unconsumed, unexpired tokens and flips them in
 * one step (the rowcount check), so a second use fails.
 */
export class InMemoryAuthDb implements AuthDb {
  readonly users = new Map<
    string,
    { id: string; email: string; passwordHash: string; emailVerifiedAt: Date | null }
  >();
  readonly tokens: AuthTokenRow[] = [];
  readonly consents: { userId: string; kind: string; grantedAt: Date }[] = [];
  private nextId = 1;

  async findUserByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email) ?? null;
  }

  async createUser(input: { email: string; passwordHash: string }) {
    const id = `user_${this.nextId++}`;
    this.users.set(id, { id, ...input, emailVerifiedAt: null });
    return { id, email: input.email };
  }

  async recordConsent(userId: string, kinds: string[], now: Date): Promise<void> {
    for (const kind of kinds) this.consents.push({ userId, kind, grantedAt: now });
  }

  async createToken(input: {
    userId: string;
    tokenHash: string;
    purpose: AuthTokenPurpose;
    expiresAt: Date;
  }): Promise<void> {
    this.tokens.push({ id: `token_${this.nextId++}`, consumedAt: null, ...input });
  }

  async consumeToken(input: { tokenHash: string; purpose: AuthTokenPurpose; now: Date }) {
    const row = this.tokens.find(
      (t) =>
        t.tokenHash === input.tokenHash &&
        t.purpose === input.purpose &&
        t.consumedAt === null &&
        t.expiresAt > input.now,
    );
    if (!row) return null; // zero rows matched — atomic single-use semantics
    row.consumedAt = input.now;
    return { id: row.id, userId: row.userId };
  }

  async invalidateOtherTokens(input: {
    userId: string;
    purpose: AuthTokenPurpose;
    exceptTokenHash: string;
    now: Date;
  }): Promise<void> {
    for (const t of this.tokens) {
      if (
        t.userId === input.userId &&
        t.purpose === input.purpose &&
        t.consumedAt === null &&
        t.tokenHash !== input.exceptTokenHash
      ) {
        t.consumedAt = input.now;
      }
    }
  }

  async setUserPasswordAndVerify(input: {
    userId: string;
    passwordHash: string;
    verifiedAt: Date;
  }): Promise<void> {
    const user = this.users.get(input.userId);
    if (!user) throw new Error(`No user ${input.userId}`);
    user.passwordHash = input.passwordHash;
    user.emailVerifiedAt = input.verifiedAt;
  }

  async markEmailVerified(input: { userId: string; verifiedAt: Date }): Promise<void> {
    const user = this.users.get(input.userId);
    if (!user) throw new Error(`No user ${input.userId}`);
    user.emailVerifiedAt = input.verifiedAt;
  }

  async lastPasswordResetAt(userId: string): Promise<Date | null> {
    const consumed = this.tokens
      .filter((t) => t.userId === userId && t.purpose === 'PASSWORD_RESET' && t.consumedAt)
      .map((t) => t.consumedAt as Date)
      .sort((a, b) => b.getTime() - a.getTime());
    return consumed[0] ?? null;
  }
}
