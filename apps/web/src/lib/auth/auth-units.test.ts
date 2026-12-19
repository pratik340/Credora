import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password';
import { EMAIL_VERIFY_TTL_MS, PASSWORD_RESET_TTL_MS, generateRawToken, hashToken } from './tokens';
import { RateLimiter, slidingWindowAllow } from './rate-limit';
import { isSessionStalePure } from './session-version';

describe('tokens', () => {
  it('generates 256-bit URL-safe tokens', () => {
    const token = generateRawToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateRawToken()).not.toBe(token);
  });

  it('hashes tokens as SHA-256 hex — never stores the raw token', () => {
    const raw = generateRawToken();
    const digest = hashToken(raw);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).not.toContain(raw);
    expect(hashToken(raw)).toBe(digest); // deterministic
  });

  it('pins the TTLs from the blueprint', () => {
    expect(EMAIL_VERIFY_TTL_MS).toBe(24 * 60 * 60_000);
    expect(PASSWORD_RESET_TTL_MS).toBe(60 * 60_000);
  });
});

describe('argon2id passwords', () => {
  it('hashes and verifies', async () => {
    const hash = await hashPassword('correct horse 9');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'correct horse 9')).toBe(true);
    expect(await verifyPassword(hash, 'wrong password 9')).toBe(false);
  });

  it('treats a malformed stored hash as a failed verification, not a crash', async () => {
    expect(await verifyPassword('not-a-hash', 'anything 1')).toBe(false);
  });
});

describe('sliding-window rate limiter', () => {
  const cfg = { maxAttempts: 3, windowMs: 60_000 };

  it('allows up to the cap inside the window', () => {
    let record: number[] = [];
    for (let now = 0; now < 3; now += 1) {
      const r = slidingWindowAllow(record, cfg, now * 1000);
      expect(r.allowed).toBe(true);
      record = r.next;
    }
  });

  it('blocks past the cap with a retry-after', () => {
    let record: number[] = [];
    for (let now = 0; now < 3; now += 1) record = slidingWindowAllow(record, cfg, now * 1000).next;
    const blocked = slidingWindowAllow(record, cfg, 3500);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(0 + 60_000 - 3500);
  });

  it('recovers once the window slides past old attempts', () => {
    let record: number[] = [];
    for (let now = 0; now < 3; now += 1) record = slidingWindowAllow(record, cfg, now * 1000).next;
    // 61s later the window is empty again
    const recovered = slidingWindowAllow(record, cfg, 61_000);
    expect(recovered.allowed).toBe(true);
  });

  it('keys independently per bucket+key', () => {
    const limiter = new RateLimiter(
      (bucket) => {
        if (bucket !== 'login') throw new Error(`unexpected bucket ${bucket}`);
        return cfg;
      },
      () => 1000,
    );
    for (let i = 0; i < 3; i += 1) expect(limiter.hit('login', 'a@b.com').allowed).toBe(true);
    expect(limiter.hit('login', 'a@b.com').allowed).toBe(false);
    expect(limiter.hit('login', 'other@b.com').allowed).toBe(true);
  });
});

describe('post-reset session invalidation (version-based, review fix 4)', () => {
  it('marks a token carrying the pre-reset version as stale', () => {
    expect(isSessionStalePure(0, 1)).toBe(true);
  });

  it('keeps a token carrying the current version', () => {
    expect(isSessionStalePure(1, 1)).toBe(false);
  });

  it('stales version-less tokens (pre-feature) and deleted users', () => {
    expect(isSessionStalePure(undefined, 1)).toBe(true);
    expect(isSessionStalePure(null, 1)).toBe(true);
    expect(isSessionStalePure(1, null)).toBe(true);
  });

  it('has no same-second edge: a reset within the same second still invalidates', () => {
    // The timestamp approach compared floor(resetAt/1000) with the token iat —
    // a session issued in the same second as the reset survived. Versions are
    // compared exactly, so the wall clock is irrelevant.
    expect(isSessionStalePure(0, 1)).toBe(true); // pre-reset version, same-second reset
  });
});
