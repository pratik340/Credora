import { describe, expect, it } from 'vitest';
import { MAX_TRACKED_KEYS, RateLimiter, slidingWindowAllow } from './rate-limit';

const cfg = { maxAttempts: 3, windowMs: 60_000 };

/** Fake clock shared by however many limiters a test creates. */
function makeClock(start: number) {
  let clock = start;
  return {
    now: () => clock,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

/** Limiter pinned to the login bucket with a fake clock and a tiny or real cap. */
function makeLimiter(clock: ReturnType<typeof makeClock>, maxTrackedKeys?: number) {
  const limiter = new RateLimiter(
    (bucket) => {
      if (bucket !== 'login') throw new Error(`unexpected bucket ${bucket}`);
      return cfg;
    },
    clock.now,
    maxTrackedKeys === undefined ? {} : { maxTrackedKeys },
  );
  return { limiter };
}

describe('rate-limiter bounded memory', () => {
  it('prunes stale keys lazily on hit, shrinking tracked memory', () => {
    const clock = makeClock(1000);
    const { limiter } = makeLimiter(clock);
    limiter.hit('login', 'a@b.com');
    limiter.hit('login', 'b@b.com');
    expect(limiter.trackedKeyCount).toBe(2);

    // Past the window both records can never allow another attempt.
    clock.advance(60_001);
    limiter.hit('login', 'c@b.com');
    expect(limiter.trackedKeyCount).toBe(1);
  });

  it('prunes stale timestamps inside a still-live record', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock);
    for (let i = 0; i < 3; i += 1) {
      expect(limiter.hit('login', 'a@b.com').allowed).toBe(true);
      clock.advance(1000);
    }
    clock.advance(57_001); // first attempt (t=0) has slid out, the later two remain
    expect(limiter.hit('login', 'a@b.com').allowed).toBe(true);
  });

  it('holds the tracked-key cap under synthetic load beyond it', () => {
    const { limiter } = makeLimiter(makeClock(1000), 5);
    for (let i = 0; i < 50; i += 1) limiter.hit('login', `spam-${i}@b.com`);
    expect(limiter.trackedKeyCount).toBe(5);

    // Re-hitting a tracked key at capacity never evicts itself.
    limiter.hit('login', 'spam-49@b.com');
    expect(limiter.trackedKeyCount).toBe(5);
  });

  it('defaults the cap to MAX_TRACKED_KEYS', () => {
    const { limiter } = makeLimiter(makeClock(1000));
    for (let i = 0; i < MAX_TRACKED_KEYS; i += 1) limiter.hit('login', `load-${i}@b.com`);
    expect(limiter.trackedKeyCount).toBe(MAX_TRACKED_KEYS);
    limiter.hit('login', 'one-more@b.com');
    expect(limiter.trackedKeyCount).toBe(MAX_TRACKED_KEYS);
  });

  it('keeps boundary behavior at exactly maxAttempts unchanged', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 2);
    expect(limiter.hit('login', 'a@b.com').allowed).toBe(true);
    clock.advance(1000);
    expect(limiter.hit('login', 'a@b.com').allowed).toBe(true);
    clock.advance(1000);
    expect(limiter.hit('login', 'a@b.com').allowed).toBe(true);
    clock.advance(1000);
    const denied = limiter.hit('login', 'a@b.com');
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBe(60_000 - 3000); // oldest attempt was at t=0

    // Identical to the pure function the limiter delegates to.
    const pure = slidingWindowAllow([], cfg, 0);
    expect(pure.allowed).toBe(true);
  });

  it('behaves identically to the unbounded limiter within capacity (burst)', () => {
    const clock = makeClock(0);
    // Cap sits above the distinct-key population: no eviction may fire, so
    // every decision must match the unbounded limiter exactly.
    const { limiter: bounded } = makeLimiter(clock, 10);
    const { limiter: unbounded } = makeLimiter(clock);
    const decisions: Array<{ allowed: boolean; retryAfterMs: number }> = [];
    const keys = new Set<string>();

    for (let i = 0; i < 500; i += 1) {
      const key = i % 3 === 0 ? 'burst@b.com' : `burst-${i % 7}@b.com`;
      keys.add(key);
      const d = bounded.hit('login', key);
      const u = unbounded.hit('login', key);
      expect(d).toEqual(u);
      decisions.push(d);
      if (i % 97 === 0) clock.advance(1); // mostly same-millisecond hits, clock barely moves
    }
    expect(keys.size).toBeGreaterThan(2); // the burst really overlaps keys
    expect(decisions.filter((d) => d.allowed).length).toBeGreaterThan(0);
    expect(decisions.filter((d) => !d.allowed).length).toBeGreaterThan(0);
    expect(bounded.trackedKeyCount).toBe(keys.size);
    expect(unbounded.trackedKeyCount).toBe(keys.size);
  });

  it('documents the eviction tradeoff: a denied-then-evicted key restarts fresh', () => {
    const { limiter } = makeLimiter(makeClock(0), 1);
    for (let i = 0; i < 3; i += 1) expect(limiter.hit('login', 'victim@b.com').allowed).toBe(true);
    expect(limiter.hit('login', 'victim@b.com').allowed).toBe(false);

    // Capacity forces the victim out; it comes back with a clean slate.
    limiter.hit('login', 'newcomer@b.com');
    expect(limiter.hit('login', 'victim@b.com').allowed).toBe(true);
  });
});
