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

describe('rate-limiter incremental pruning', () => {
  it('pays zero prune work per hit while nothing has expired (operation count)', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 100);
    for (let i = 0; i < 100; i += 1) limiter.hit('login', `warm-${i}@b.com`);
    expect(limiter.pruneOperations).toBe(0);

    // Sustained traffic over the same live keys: no expiry, no prune pops.
    for (let i = 0; i < 1000; i += 1) limiter.hit('login', `warm-${i % 100}@b.com`);
    expect(limiter.pruneOperations).toBe(0);
    expect(limiter.trackedKeyCount).toBe(100);
  });

  it('prunes exactly the expired records in a single hit after the window slides', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 100);
    for (let i = 0; i < 25; i += 1) limiter.hit('login', `k-${i}@b.com`);
    expect(limiter.trackedKeyCount).toBe(25);

    clock.advance(60_001);
    limiter.hit('login', 'fresh@b.com');
    expect(limiter.trackedKeyCount).toBe(1);
    expect(limiter.pruneOperations).toBe(25); // one pop per expired record, nothing more

    // With nothing left due, further hits do no prune work at all.
    limiter.hit('login', 'fresh@b.com');
    expect(limiter.pruneOperations).toBe(25);
  });

  it('matches the unbounded limiter under sustained traffic across window slides', () => {
    const clock = makeClock(0);
    // Cap sits above the distinct-key population: no eviction may fire, so
    // every decision must match the unbounded limiter exactly, expiries included.
    const { limiter: bounded } = makeLimiter(clock, 100);
    const { limiter: unbounded } = makeLimiter(clock);
    let allowed = 0;
    let denied = 0;

    for (let i = 0; i < 3000; i += 1) {
      const key = `client-${i % 40}@b.com`;
      const b = bounded.hit('login', key);
      const u = unbounded.hit('login', key);
      expect(b).toEqual(u);
      if (b.allowed) allowed += 1;
      else denied += 1;
      if (i % 50 === 0) clock.advance(1500); // slides windows so records expire mid-stream
    }
    expect(allowed).toBeGreaterThan(0);
    expect(denied).toBeGreaterThan(0);
    expect(bounded.trackedKeyCount).toBe(unbounded.trackedKeyCount);
  });

  it('bounds the expiry heap under re-hit churn at capacity', () => {
    const { limiter } = makeLimiter(makeClock(0), 10);
    for (let i = 0; i < 2000; i += 1) {
      limiter.hit('login', `churn-${i % 10}@b.com`);
      expect(limiter.expiryHeapSize).toBeLessThanOrEqual(20); // 2x the tracked-key cap
    }
    expect(limiter.trackedKeyCount).toBe(10);
  });

  it('drops expired records on schedule and never resurrects evicted ones', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 2);
    limiter.hit('login', 'a@b.com');
    limiter.hit('login', 'b@b.com');
    limiter.hit('login', 'c@b.com'); // evicts 'a'
    expect(limiter.trackedKeyCount).toBe(2);

    clock.advance(60_001);
    // One hit prunes both due records; 'a' is gone from the store, so its
    // stale heap entry is skipped rather than deleting live state.
    expect(limiter.hit('login', 'd@b.com').allowed).toBe(true);
    expect(limiter.trackedKeyCount).toBe(1);
    expect(limiter.expiryHeapSize).toBe(1);
  });

  it('does not extend a denied key: the record still expires on schedule', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 10);
    for (let i = 0; i < 3; i += 1) expect(limiter.hit('login', 'a@b.com').allowed).toBe(true);
    expect(limiter.hit('login', 'a@b.com').allowed).toBe(false);
    expect(limiter.expiryHeapSize).toBe(1); // the denial pushed no heap entry

    clock.advance(60_001);
    // The window slid past every attempt: the client gets a fresh budget,
    // exactly as the unbounded limiter would decide.
    expect(limiter.hit('login', 'a@b.com').allowed).toBe(true);
    expect(limiter.expiryHeapSize).toBe(1);
  });
});

/**
 * Sift-ordering regression: ExpiryHeap is private, so heap order is verified
 * through the limiter's observable surface. Every hit runs pruneDue first and
 * pruneDue pops in heap order, so per-hit tracked-key counts pin the pop
 * order exactly. All clocks are injected — nothing here depends on real time.
 */
describe('expiry-heap ordering (sift-down regression)', () => {
  /** Independent reference model: sliding window plus eager deadline expiry. */
  class ReferenceLimiter {
    private records = new Map<string, number[]>();

    hit(key: string, now: number): { allowed: boolean; retryAfterMs: number } {
      const windowStart = now - cfg.windowMs;
      const recent = (this.records.get(key) ?? []).filter((ts) => ts > windowStart);
      let allowed: boolean;
      let retryAfterMs: number;
      if (recent.length >= cfg.maxAttempts) {
        allowed = false;
        const oldest = recent[0] ?? now;
        retryAfterMs = Math.max(0, oldest + cfg.windowMs - now);
      } else {
        allowed = true;
        retryAfterMs = 0;
        recent.push(now);
      }
      this.records.set(key, recent);
      for (const [k, rec] of this.records) {
        const newest = rec[rec.length - 1];
        if (newest !== undefined && newest + cfg.windowMs <= now) this.records.delete(k);
      }
      return { allowed, retryAfterMs };
    }

    /** Keys a correctly-pruning limiter would still be tracking at `now`. */
    liveCount(now: number): number {
      let n = 0;
      for (const rec of this.records.values()) {
        const newest = rec[rec.length - 1];
        if (newest !== undefined && newest + cfg.windowMs > now) n += 1;
      }
      return n;
    }
  }

  /** Deterministic LCG: same seed, same sequence, no timing luck. */
  function seededRand(seed: number): (n: number) => number {
    let state = seed >>> 0;
    return (n: number) => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state % n;
    };
  }

  it('pops expired entries in strict deadline order across multiple heap levels', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 100);
    // Prune trigger: three hits saturate (or re-saturate) the trigger key and
    // the fourth is always denied — a denied hit changes no heap state and
    // still runs pruneDue, so checkpoints observe pruning without perturbing
    // the keys under test.
    const triggerPrune = (): void => {
      limiter.hit('login', 'trig@b.com');
      limiter.hit('login', 'trig@b.com');
      limiter.hit('login', 'trig@b.com');
      expect(limiter.hit('login', 'trig@b.com').allowed).toBe(false);
    };
    // 20 keys with staggered deadlines 60000..79000, then the first 10 are
    // re-hit at t=20000: their live deadlines all move to 80000 and their old
    // heap entries (60000..69000) become stale but are not yet popped. The
    // heap is ~5 levels deep and every prune below sifts across them.
    for (let i = 0; i < 20; i += 1) {
      expect(limiter.hit('login', `k-${i}@b.com`).allowed).toBe(true);
      clock.advance(1000);
    }
    for (let i = 0; i < 10; i += 1) expect(limiter.hit('login', `k-${i}@b.com`).allowed).toBe(true);

    clock.advance(49_500); // t=69500: only the ten stale deadlines have passed
    triggerPrune(); // first call admits trig: 20 k-keys + trig
    expect(limiter.trackedKeyCount).toBe(21); // stale pops skip; nothing deleted
    for (let i = 10; i < 20; i += 1) {
      clock.advance(1000); // t=70500..79500: exactly k-i's deadline passes
      triggerPrune();
      expect(limiter.trackedKeyCount).toBe(21 - (i - 10) - 1);
    }
    // t=80500: the ten equal 80000 deadlines pass together.
    clock.advance(1000);
    triggerPrune();
    expect(limiter.trackedKeyCount).toBe(1); // only trig
    expect(limiter.hit('login', 'fresh@b.com').allowed).toBe(true);
    expect(limiter.trackedKeyCount).toBe(2);
  });

  it('prunes a high-cardinality population in deadline order and drains fully', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 1000);
    const n = 500;
    for (let i = 0; i < n; i += 1) {
      expect(limiter.hit('login', `k-${i}@b.com`).allowed).toBe(true);
      clock.advance(100);
    }
    // Deadlines run 60000..109900 in 100ms steps; the heap is ~9 levels deep.
    // Each fresh probe lands inside k-i's own 100ms deadline slot (t_i =
    // 60050 + 100i), so exactly one k-key expires per probe hit and the
    // tracked count must fall by exactly one key per step.
    clock.advance(10_050); // t=60050
    for (let i = 0; i < n; i += 1) {
      expect(limiter.hit('login', `probe-${i}@b.com`).allowed).toBe(true);
      expect(limiter.trackedKeyCount).toBe(n - (i + 1) + (i + 1));
      clock.advance(100);
    }
    expect(limiter.trackedKeyCount).toBe(n); // all k-keys gone, 500 probes live
    clock.advance(60_001); // past every probe deadline
    expect(limiter.hit('login', 'last@b.com').allowed).toBe(true);
    expect(limiter.trackedKeyCount).toBe(1);
  });

  it('keeps deadline order after compactExpiries rebuilds the heap (sift-up path)', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 10);
    // Saturate the prune trigger up front; it is re-saturated after its
    // record slides out and only triggers pruneDue at the checkpoints.
    for (let i = 0; i < 3; i += 1) limiter.hit('login', 'trig@b.com');
    // Two passes over 10 keys with staggered insertion: every key carries a
    // live plus a stale entry (20 heap entries), and k-0's third attempt at
    // t=2000 pushes the 21st — past 2x the cap, so compactExpiries rebuilds.
    // The rebuild pushes in Map insertion order, which is NOT deadline order
    // (k-0 holds the largest deadline), so the sift-up path does real work.
    for (let k = 0; k < 10; k += 1) {
      expect(limiter.hit('login', `k-${k}@b.com`).allowed).toBe(true);
      clock.advance(100);
    }
    for (let k = 0; k < 10; k += 1) {
      expect(limiter.hit('login', `k-${k}@b.com`).allowed).toBe(true);
      clock.advance(100);
    }
    expect(limiter.hit('login', 'k-0@b.com').allowed).toBe(true);
    expect(limiter.trackedKeyCount).toBe(10);
    expect(limiter.expiryHeapSize).toBeLessThanOrEqual(20); // rebuilt to store size

    clock.advance(59_101); // t=61101: k-1's live deadline (61100) has passed
    limiter.hit('login', 'trig@b.com'); // re-admitted, then re-saturated
    limiter.hit('login', 'trig@b.com');
    limiter.hit('login', 'trig@b.com');
    for (let i = 1; i <= 9; i += 1) {
      expect(limiter.hit('login', 'trig@b.com').allowed).toBe(false);
      expect(limiter.trackedKeyCount).toBe(1 + (10 - i)); // trig + remaining k-keys
      clock.advance(100);
    }
    // t=62001: k-0's rebuilt deadline (62000) passes last, in order.
    expect(limiter.hit('login', 'trig@b.com').allowed).toBe(false);
    expect(limiter.trackedKeyCount).toBe(1);
  });

  it('skips superseded entries without deleting the still-live record', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 100);
    expect(limiter.hit('login', 'a@b.com').allowed).toBe(true); // due 60000
    clock.advance(30_000);
    expect(limiter.hit('login', 'a@b.com').allowed).toBe(true); // due 90000, old entry stale
    for (let i = 0; i < 3; i += 1) limiter.hit('login', 'trig@b.com'); // saturated trigger
    clock.advance(30_001); // t=60001: a's ORIGINAL deadline has passed
    expect(limiter.hit('login', 'trig@b.com').allowed).toBe(false); // trigger prune
    // The stale entry must be skipped: 'a' stays live until its new deadline.
    expect(limiter.trackedKeyCount).toBe(2);
    clock.advance(30_000); // t=90001: 'a' and trig are both due now
    // trig is re-allowed here (its own attempts slid out); the hit still
    // prunes 'a' before the decision.
    expect(limiter.hit('login', 'trig@b.com').allowed).toBe(true);
    expect(limiter.trackedKeyCount).toBe(1); // only trig remains
  });

  it('matches an independent reference model under deterministic churn (no eviction)', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 200); // cap above the key population
    const ref = new ReferenceLimiter();
    const rand = seededRand(0x5eed);
    for (let step = 0; step < 4000; step += 1) {
      const key = `client-${rand(100)}@b.com`;
      const now = clock.now();
      const got = limiter.hit('login', key);
      const want = ref.hit(key, now);
      expect(got.allowed).toBe(want.allowed);
      expect(got.retryAfterMs).toBe(want.retryAfterMs);
      // Compare retention at the clock the limiter was actually hit at: it
      // prunes on hits, so records expiring between hits legitimately lag.
      if (step % 25 === 0) {
        expect(limiter.trackedKeyCount).toBe(ref.liveCount(now));
        expect(limiter.expiryHeapSize).toBeLessThanOrEqual(400); // 2x the cap
      }
      if (step % 3 === 0) clock.advance(rand(5000));
    }
  });

  it('keeps capacity pressure from evicting active keys when pruning works', () => {
    const clock = makeClock(0);
    const { limiter } = makeLimiter(clock, 30);
    const ref = new ReferenceLimiter();
    const active = Array.from({ length: 10 }, (_, i) => `active-${i}@b.com`);
    for (let round = 0; round < 400; round += 1) {
      // One-shot keys spaced 20s apart: each expires 60s after its one hit.
      const oneShot = `one-shot-${round}@b.com`;
      const now = clock.now();
      const got = limiter.hit('login', oneShot);
      const want = ref.hit(oneShot, now);
      expect(got.allowed).toBe(want.allowed);
      expect(got.retryAfterMs).toBe(want.retryAfterMs);
      for (const key of active) {
        const g = limiter.hit('login', key);
        const w = ref.hit(key, clock.now());
        expect(g.allowed).toBe(w.allowed);
        expect(g.retryAfterMs).toBe(w.retryAfterMs);
      }
      // Live keys stay well under the cap, so the limiter must track exactly
      // the reference set (checked at the hit clock, before advancing). A
      // broken heap that retains stale keys would push the store over the
      // cap and silently evict active keys.
      expect(ref.liveCount(clock.now())).toBeLessThanOrEqual(13);
      expect(limiter.trackedKeyCount).toBe(ref.liveCount(clock.now()));
      clock.advance(20_000);
    }
  });
});
