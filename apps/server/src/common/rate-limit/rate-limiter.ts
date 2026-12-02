export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Milliseconds until the caller's current window resets. */
  retryAfterMs: number;
};

export type FixedWindowRateLimiterOptions = {
  limit: number;
  windowMs: number;
  /** Hard cap on tracked keys; the oldest windows are evicted beyond it. */
  maxKeys?: number;
  now?: () => number;
};

type Bucket = { count: number; resetAt: number };

/** In-memory fixed-window counter keyed by client (e.g. IP). */
export class FixedWindowRateLimiter {
  readonly limit: number;
  readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, Bucket>();
  private lastSweepAt: number;

  constructor(options: FixedWindowRateLimiterOptions) {
    this.limit = options.limit;
    this.windowMs = options.windowMs;
    this.maxKeys = options.maxKeys ?? 10_000;
    this.now = options.now ?? Date.now;
    this.lastSweepAt = this.now();
  }

  get size(): number {
    return this.buckets.size;
  }

  hit(key: string): RateLimitResult {
    const now = this.now();
    if (now - this.lastSweepAt >= this.windowMs) {
      this.sweep(now);
    }

    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (bucket) {
        this.buckets.delete(key);
      }
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
      this.enforceCap(now);
    }

    bucket.count++;
    const allowed = bucket.count <= this.limit;
    return {
      allowed,
      limit: this.limit,
      remaining: Math.max(0, this.limit - bucket.count),
      retryAfterMs: Math.max(0, bucket.resetAt - now),
    };
  }

  /** Drops every bucket whose window has ended. */
  sweep(now = this.now()): void {
    this.lastSweepAt = now;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }

  private enforceCap(now: number): void {
    if (this.buckets.size <= this.maxKeys) {
      return;
    }
    this.sweep(now);
    // Map iteration is insertion order, and buckets are re-inserted when their
    // window restarts, so the first keys are the oldest windows.
    for (const key of this.buckets.keys()) {
      if (this.buckets.size <= this.maxKeys) {
        break;
      }
      this.buckets.delete(key);
    }
  }
}
