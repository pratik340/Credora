import { describe, expect, it, vi } from 'vitest';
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

  it('logs the malformed-hash failure through the structured logger — never the raw hash or error object', async () => {
    // A stored value shaped like a real argon2id hash whose fields carry
    // secret-looking content: if any of it reached the log line, the raw-hash
    // assertion below would fail.
    const storedHash =
      '$argon2id$v=19$m=19456,t=2,p=1$SECRETSALT$SECRETHASHVALUE';
    const lines: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk));
      return true;
    });
    try {
      expect(await verifyPassword(storedHash, 'anything 1')).toBe(false);
    } finally {
      write.mockRestore();
    }

    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(line.event).toBe('password_verify_malformed_hash');
    expect(line.level).toBe('error');
    const emitted = JSON.stringify(line);
    // The raw stored hash and its secret-bearing fields never appear...
    expect(emitted).not.toContain(storedHash);
    expect(emitted).not.toContain('SECRETSALT');
    expect(emitted).not.toContain('SECRETHASHVALUE');
    // ...and neither does the password under verification.
    expect(emitted).not.toContain('anything 1');
    // Only the safe error surface is emitted — no stack, no raw object.
    expect(line.error).toEqual({ name: expect.any(String), message: expect.any(String) });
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
