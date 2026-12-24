import type { AuthTokenPurpose } from '@prisma/client';
import type { AuthDb } from '../auth-db';

/**
 * Lazy purge of one user's stale tokens (P5-H): consumed or already-expired
 * rows have no remaining use, so issuance and atomic consumption reclaim them
 * in the same pass. Mirrors purgeStaleTokens in the Prisma adapter exactly —
 * always scoped to one userId + purpose.
 */
function purgeStaleTokens(
  tokens: AuthTokenRow[],
  userId: string,
  purpose: AuthTokenPurpose,
  now: Date,
): void {
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const t = tokens[i];
    if (t?.userId === userId && t.purpose === purpose && (t.consumedAt !== null || t.expiresAt < now)) {
      tokens.splice(i, 1);
    }
  }
}

interface AuthTokenRow {
  id: string;
  userId: string;
  tokenHash: string;
  purpose: AuthTokenPurpose;
  expiresAt: Date;
  consumedAt: Date | null;
}

interface FakeUser {
  id: string;
  email: string;
  passwordHash: string;
  emailVerifiedAt: Date | null;
  sessionVersion: number;
}

/**
 * In-memory AuthDb for flow tests. Mirrors the atomic semantics of the
 * Prisma implementation: each atomic op VALIDATES everything first, then
 * applies all mutations in one synchronous pass — a mid-transaction failure
 * (via `failNext`) leaves no partial state, matching the transaction
 * rollback the real database performs.
 */
export class InMemoryAuthDb implements AuthDb {
  readonly users = new Map<string, FakeUser>();
  readonly tokens: AuthTokenRow[] = [];
  readonly consents: { userId: string; kind: string; grantedAt: Date }[] = [];
  private nextId = 1;

  /**
   * Test hook: the next call to the named atomic op throws AFTER validation
   * but BEFORE any mutation — simulating a transaction failure so tests can
   * assert nothing was applied (the rollback contract).
   */
  failNext: 'verifyEmail' | 'resetPassword' | null = null;

  async findUserByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email) ?? null;
  }

  async createUser(input: { email: string; passwordHash: string }) {
    const id = `user_${this.nextId++}`;
    this.users.set(id, { id, ...input, emailVerifiedAt: null, sessionVersion: 0 });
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
    now: Date;
  }): Promise<void> {
    purgeStaleTokens(this.tokens, input.userId, input.purpose, input.now);
    this.tokens.push({
      id: `token_${this.nextId++}`,
      userId: input.userId,
      tokenHash: input.tokenHash,
      purpose: input.purpose,
      expiresAt: input.expiresAt,
      consumedAt: null,
    });
  }

  async rotateVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    // Mirrors the Prisma transaction: a missing user rotates nothing (the
    // real impl's row lock finds no row and returns), then — atomically —
    // every outstanding verify token is consumed and the fresh one created.
    if (!this.users.has(input.userId)) return;
    for (const t of this.tokens) {
      if (t.userId === input.userId && t.purpose === 'EMAIL_VERIFY' && t.consumedAt === null) {
        t.consumedAt = input.now;
      }
    }
    purgeStaleTokens(this.tokens, input.userId, 'EMAIL_VERIFY', input.now);
    this.tokens.push({
      id: `token_${this.nextId++}`,
      userId: input.userId,
      tokenHash: input.tokenHash,
      purpose: 'EMAIL_VERIFY',
      expiresAt: input.expiresAt,
      consumedAt: null,
    });
  }

  async findTokenOwner(tokenHash: string) {
    const row = this.tokens.find((t) => t.tokenHash === tokenHash);
    if (!row) return null;
    return { userId: row.userId, email: this.users.get(row.userId)?.email ?? '' };
  }

  async verifyEmailAtomically(input: { tokenHash: string; now: Date }) {
    // Validate first (the equivalent of the tx's WHERE clauses)...
    const row = this.tokens.find(
      (t) => t.tokenHash === input.tokenHash && t.purpose === 'EMAIL_VERIFY' && t.consumedAt === null && t.expiresAt > input.now,
    );
    if (!row) return null; // zero rows matched — atomic single-use semantics
    const user = this.users.get(row.userId);
    if (!user) return null;
    if (this.failNext === 'verifyEmail') {
      this.failNext = null;
      throw new Error('injected transaction failure');
    }
    // ...then apply everything — no mutation happens on the failure path.
    row.consumedAt = input.now;
    user.emailVerifiedAt = input.now;
    // Purge last, mirroring the Prisma adapter's in-transaction ordering.
    purgeStaleTokens(this.tokens, row.userId, 'EMAIL_VERIFY', input.now);
    return { userId: row.userId };
  }

  async resetPasswordAtomically(input: { tokenHash: string; passwordHash: string; now: Date }) {
    // Validate first: token row AND user row, before touching anything.
    const row = this.tokens.find(
      (t) => t.tokenHash === input.tokenHash && t.purpose === 'PASSWORD_RESET' && t.consumedAt === null && t.expiresAt > input.now,
    );
    if (!row) return null; // zero rows matched — atomic single-use semantics
    const user = this.users.get(row.userId);
    if (!user) return null;
    if (this.failNext === 'resetPassword') {
      this.failNext = null;
      throw new Error('injected transaction failure');
    }
    // ...then apply all three effects in one pass.
    row.consumedAt = input.now;
    user.passwordHash = input.passwordHash;
    user.emailVerifiedAt = input.now; // a successful reset proves email ownership
    user.sessionVersion += 1;
    for (const t of this.tokens) {
      if (t.userId === row.userId && t.purpose === 'PASSWORD_RESET' && t.consumedAt === null && t.tokenHash !== input.tokenHash) {
        t.consumedAt = input.now;
      }
    }
    // Deliberately NO lazy purge here (P5-H): consumed reset rows must
    // survive until the next issuance sweep — resetPassword keys redemption
    // attempts (including replays) by the token owner's account, and purging
    // here would drop those attempts into an unattributed per-token bucket.
    return { userId: row.userId };
  }

  async getSessionVersion(userId: string): Promise<number | null> {
    return this.users.get(userId)?.sessionVersion ?? null;
  }
}
