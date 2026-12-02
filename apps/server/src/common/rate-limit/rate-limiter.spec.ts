import { FixedWindowRateLimiter } from './rate-limiter';

describe('FixedWindowRateLimiter', () => {
  let now: number;
  const clock = () => now;

  beforeEach(() => {
    now = 1_000_000;
  });

  it('allows up to the limit then blocks within the window', () => {
    const limiter = new FixedWindowRateLimiter({
      limit: 3,
      windowMs: 1000,
      now: clock,
    });

    const results = [1, 2, 3, 4, 5].map(() => limiter.hit('1.2.3.4'));
    expect(results.map((r) => r.allowed)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(results[0].remaining).toBe(2);
    expect(results[3].remaining).toBe(0);
    expect(results[3].retryAfterMs).toBe(1000);
  });

  it('tracks keys independently', () => {
    const limiter = new FixedWindowRateLimiter({
      limit: 1,
      windowMs: 1000,
      now: clock,
    });
    expect(limiter.hit('a').allowed).toBe(true);
    expect(limiter.hit('a').allowed).toBe(false);
    expect(limiter.hit('b').allowed).toBe(true);
  });

  it('resets once the window ends', () => {
    const limiter = new FixedWindowRateLimiter({
      limit: 1,
      windowMs: 1000,
      now: clock,
    });
    expect(limiter.hit('a').allowed).toBe(true);
    now += 400;
    const blocked = limiter.hit('a');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(600);
    now += 600;
    expect(limiter.hit('a').allowed).toBe(true);
  });

  it('sweeps expired buckets so the map does not grow forever', () => {
    const limiter = new FixedWindowRateLimiter({
      limit: 5,
      windowMs: 1000,
      now: clock,
    });
    for (let i = 0; i < 100; i++) {
      limiter.hit(`ip-${i}`);
    }
    expect(limiter.size).toBe(100);

    now += 1000;
    limiter.hit('fresh');
    expect(limiter.size).toBe(1);
  });

  it('evicts the oldest windows beyond maxKeys', () => {
    const limiter = new FixedWindowRateLimiter({
      limit: 1,
      windowMs: 60_000,
      maxKeys: 3,
      now: clock,
    });
    for (const key of ['a', 'b', 'c', 'd', 'e']) {
      limiter.hit(key);
      now += 1;
    }
    expect(limiter.size).toBe(3);
    // `a` was evicted, so it starts a fresh window; `e` is still limited.
    expect(limiter.hit('a').allowed).toBe(true);
    expect(limiter.hit('e').allowed).toBe(false);
  });
});
