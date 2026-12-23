/**
 * In-memory sliding-window rate limiter for the auth endpoints.
 *
 * MVP posture (blueprint): per-IP and per-account caps on login, register,
 * and reset. Single-instance in-memory storage is acceptable for the
 * serverless MVP at Phase 0 traffic; a shared store (e.g. Redis/Upstash) is
 * the upgrade path once multi-instance deployment arrives.
 *
 * Memory is bounded two ways:
 * - Lazy pruning: every hit drops records whose newest timestamp has fallen
 *   out of their own window — they can never allow another attempt.
 * - A hard cap on tracked keys: once the cap is reached, oldest-inserted
 *   keys are evicted before a new key is admitted. Tradeoff: an evicted key
 *   restarts with a clean slate, so a client that was being denied may retry
 *   sooner than its window allows. Under capacity decisions are identical
 *   to the unbounded limiter.
 */

export interface RateLimitConfig {
  /** Maximum attempts allowed inside the window. */
  maxAttempts: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** Milliseconds until the next attempt may pass. 0 when allowed. */
  retryAfterMs: number;
}

/** Monotone-safe sliding window. Timestamps older than the window are dropped. */
export function slidingWindowAllow(
  record: number[],
  cfg: RateLimitConfig,
  now: number,
): { allowed: boolean; retryAfterMs: number; next: number[] } {
  const windowStart = now - cfg.windowMs;
  const recent = record.filter((ts) => ts > windowStart);
  if (recent.length >= cfg.maxAttempts) {
    const oldest = recent[0] ?? now;
    return { allowed: false, retryAfterMs: Math.max(0, oldest + cfg.windowMs - now), next: recent };
  }
  recent.push(now);
  return { allowed: true, retryAfterMs: 0, next: recent };
}

/**
 * Hard cap on keys tracked across all buckets. 10,000 is orders of magnitude
 * above legitimate Phase 0 traffic for a single instance, while worst-case
 * memory stays small: each record holds at most one timestamp per attempt
 * inside its window, and attempts per window are capped by maxAttempts.
 */
export const MAX_TRACKED_KEYS = 10_000;

/** Optional constructor overrides (tests use small caps and fake clocks). */
export interface RateLimiterOptions {
  maxTrackedKeys?: number;
}

/** Private store entry: the record plus its window captured at admission. */
interface StoreEntry {
  windowMs: number;
  record: number[];
}

export class RateLimiter {
  private readonly store = new Map<string, StoreEntry>();
  private readonly maxTrackedKeys: number;

  constructor(
    private readonly cfgFor: (bucket: string, key: string) => RateLimitConfig,
    private readonly now: () => number = () => Date.now(),
    options: RateLimiterOptions = {},
  ) {
    this.maxTrackedKeys = options.maxTrackedKeys ?? MAX_TRACKED_KEYS;
  }

  /** Keys currently tracked; for tests and future ops metrics. */
  get trackedKeyCount(): number {
    return this.store.size;
  }

  /** Check and consume one attempt. Returns the decision; records only when allowed. */
  hit(bucket: string, key: string): RateLimitDecision {
    const cfg = this.cfgFor(bucket, key);
    const nowMs = this.now();
    const storeKey = `${bucket}:${key}`;
    this.pruneStale(nowMs);
    if (!this.store.has(storeKey) && this.store.size >= this.maxTrackedKeys) {
      this.evictOldest(this.store.size - this.maxTrackedKeys + 1);
    }
    const record = this.store.get(storeKey)?.record ?? [];
    const { allowed, retryAfterMs, next } = slidingWindowAllow(record, cfg, nowMs);
    this.store.set(storeKey, { windowMs: cfg.windowMs, record: next });
    return { allowed, retryAfterMs };
  }

  reset(): void {
    this.store.clear();
  }

  /** Drop every record that can no longer influence a decision. */
  private pruneStale(nowMs: number): void {
    for (const [storeKey, entry] of this.store) {
      const newest = entry.record[entry.record.length - 1];
      // Dead once the newest attempt has slid out of the window:
      // slidingWindowAllow would filter it to empty and admit fresh anyway.
      if (newest === undefined || newest <= nowMs - entry.windowMs) {
        this.store.delete(storeKey);
      }
    }
  }

  /** Evict `count` oldest-inserted keys; callers evict only to admit a new key. */
  private evictOldest(count: number): void {
    for (const storeKey of this.store.keys()) {
      if (count <= 0) break;
      this.store.delete(storeKey);
      count -= 1;
    }
  }
}

export const RATE_LIMITS: Record<string, RateLimitConfig> = {
  login: { maxAttempts: 5, windowMs: 15 * 60_000 },
  register: { maxAttempts: 3, windowMs: 60 * 60_000 },
  // Issuance of reset links only. Deliberately SEPARATE from the redemption
  // budget below: unauthenticated request spam can exhaust this cap, and it
  // must never block the legitimate token holder from completing a reset.
  reset: { maxAttempts: 3, windowMs: 60 * 60_000 },
  // Valid-token redemption budget, owned by the completion step alone.
  resetComplete: { maxAttempts: 5, windowMs: 15 * 60_000 },
};

export function authRateLimitConfig(bucket: string): RateLimitConfig {
  const cfg = RATE_LIMITS[bucket];
  if (!cfg) throw new Error(`Unknown rate limit bucket: ${bucket}`);
  return cfg;
}
