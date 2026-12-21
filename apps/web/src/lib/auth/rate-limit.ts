/**
 * In-memory sliding-window rate limiter for the auth endpoints.
 *
 * MVP posture (blueprint): per-IP and per-account caps on login, register,
 * and reset. Single-instance in-memory storage is acceptable for the
 * serverless MVP at Phase 0 traffic; a shared store (e.g. Redis/Upstash) is
 * the upgrade path once multi-instance deployment arrives.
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

export class RateLimiter {
  private readonly store = new Map<string, number[]>();

  constructor(
    private readonly cfgFor: (bucket: string, key: string) => RateLimitConfig,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Check and consume one attempt. Returns the decision; records only when allowed. */
  hit(bucket: string, key: string): RateLimitDecision {
    const cfg = this.cfgFor(bucket, key);
    const record = this.store.get(`${bucket}:${key}`) ?? [];
    const { allowed, retryAfterMs, next } = slidingWindowAllow(record, cfg, this.now());
    this.store.set(`${bucket}:${key}`, next);
    return { allowed, retryAfterMs };
  }

  reset(): void {
    this.store.clear();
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
