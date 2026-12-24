/**
 * In-memory sliding-window rate limiter for the auth endpoints.
 *
 * MVP posture (blueprint): per-IP and per-account caps on login, register,
 * and reset. Single-instance in-memory storage is acceptable for the
 * serverless MVP at Phase 0 traffic; a shared store (e.g. Redis/Upstash) is
 * the upgrade path once multi-instance deployment arrives.
 *
 * Memory is bounded two ways:
 * - Incremental pruning: every record carries the deadline at which its
 *   newest attempt slides out of its window, and a min-heap of those
 *   deadlines lets each hit drop only exactly-expired records — O(1) when
 *   nothing has expired, O(log n) amortized per expired record — instead of
 *   scanning every tracked key on every hit.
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
  /** Deadline at which the newest attempt slides out; the heap ordering key. */
  dueAt: number;
}

/** Heap entry: a record's expiry deadline, guarded for staleness on pop. */
interface ExpiryEntry {
  dueAt: number;
  storeKey: string;
  entry: StoreEntry;
}

/** Minimal dependency-free binary min-heap ordered by dueAt. */
class ExpiryHeap {
  private readonly items: ExpiryEntry[] = [];

  get size(): number {
    return this.items.length;
  }

  peek(): ExpiryEntry | undefined {
    return this.items[0];
  }

  pop(): ExpiryEntry | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (top !== undefined && last !== undefined && this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        const leftItem = this.items[left];
        const rightItem = this.items[right];
        const smallestItem = this.items[smallest];
        if (smallestItem === undefined) break;
        if (leftItem !== undefined && leftItem.dueAt < smallestItem.dueAt) {
          smallest = left;
        }
        const newSmallest = this.items[smallest];
        if (newSmallest === undefined) break;
        if (rightItem !== undefined && rightItem.dueAt < newSmallest.dueAt) {
          smallest = right;
        }
        if (smallest === i) break;
        const a = this.items[smallest];
        const b = this.items[i];
        if (a === undefined || b === undefined) break;
        // Genuine exchange: the child (a) moves up into the parent slot, the
        // parent (b) moves down into the child slot. Writing a/b back to their
        // own slots here would be a no-op and silently break heap order.
        this.items[smallest] = b;
        this.items[i] = a;
        i = smallest;
      }
    }
    return top;
  }

  push(entry: ExpiryEntry): void {
    this.items.push(entry);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const parentItem = this.items[parent];
      const currentItem = this.items[i];
      if (parentItem === undefined || currentItem === undefined) break;
      if (parentItem.dueAt <= currentItem.dueAt) break;
      this.items[parent] = currentItem;
      this.items[i] = parentItem;
      i = parent;
    }
  }
  clear(): void {
    this.items.length = 0;
  }
}

export class RateLimiter {
  private readonly store = new Map<string, StoreEntry>();
  /** Min-heap of record expiry deadlines behind the incremental pruning. */
  private readonly expiries = new ExpiryHeap();
  private readonly maxTrackedKeys: number;

  /** Cumulative heap pops while pruning; lets tests assert bounded prune work. */
  private pruneOpsTotal = 0;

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

  /** Cumulative expiry-heap pops; a hit pays O(1) prune work when nothing expired. */
  get pruneOperations(): number {
    return this.pruneOpsTotal;
  }

  /** Pending heap entries; stays within 2x the tracked-key cap (see compactExpiries). */
  get expiryHeapSize(): number {
    return this.expiries.size;
  }

  /** Check and consume one attempt. Returns the decision; records only when allowed. */
  hit(bucket: string, key: string): RateLimitDecision {
    const cfg = this.cfgFor(bucket, key);
    const nowMs = this.now();
    const storeKey = `${bucket}:${key}`;
    this.pruneDue(nowMs);
    if (!this.store.has(storeKey) && this.store.size >= this.maxTrackedKeys) {
      this.evictOldest(this.store.size - this.maxTrackedKeys + 1);
    }
    const existing = this.store.get(storeKey);
    const { allowed, retryAfterMs, next } = slidingWindowAllow(existing?.record ?? [], cfg, nowMs);
    const prevDueAt = existing?.dueAt;
    // The newest attempt decides when the record can no longer influence a
    // decision. Entries mutate in place so heap identity checks stay valid.
    const dueAt = (next[next.length - 1] ?? nowMs) + cfg.windowMs;
    const entry = existing ?? { windowMs: cfg.windowMs, record: next, dueAt };
    entry.windowMs = cfg.windowMs;
    entry.record = next;
    entry.dueAt = dueAt;
    if (!existing) this.store.set(storeKey, entry);
    // A denied hit leaves the deadline untouched — no heap entry. An allowed
    // hit extends it; the superseded heap entry is skipped when it comes due.
    if (prevDueAt === undefined || prevDueAt !== dueAt) {
      this.expiries.push({ dueAt, storeKey, entry });
    }
    if (this.expiries.size > this.maxTrackedKeys * 2) this.compactExpiries();
    return { allowed, retryAfterMs };
  }

  reset(): void {
    this.store.clear();
    this.expiries.clear();
    this.pruneOpsTotal = 0;
  }

  /**
   * Incremental pruning: pop only records whose newest attempt has slid out
   * of their window. Replaces the previous full-Map scan, which cost
   * O(tracked keys) on every hit.
   */
  private pruneDue(nowMs: number): void {
    for (;;) {
      const top = this.expiries.peek();
      if (top === undefined || top.dueAt > nowMs) break;
      this.expiries.pop();
      this.pruneOpsTotal += 1;
      const live = this.store.get(top.storeKey);
      // Staleness guard: skip entries superseded by a later deadline for the
      // same (mutated-in-place) record or removed by eviction — the live
      // record carries its own current deadline.
      if (live === top.entry && live.dueAt === top.dueAt) {
        this.store.delete(top.storeKey);
      }
    }
  }

  /** Rebuild the heap from live records only, dropping stale entries. */
  private compactExpiries(): void {
    this.expiries.clear();
    for (const [storeKey, entry] of this.store) {
      this.expiries.push({ dueAt: entry.dueAt, storeKey, entry });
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
