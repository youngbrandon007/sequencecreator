import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import { FixedWindowRateLimiter, type RateLimitResult } from './rate-limiter';

export type RateLimitBucket = 'create' | 'lookup' | 'ws';

@Injectable()
export class RateLimitService {
  private readonly limiters: Record<RateLimitBucket, FixedWindowRateLimiter>;

  constructor(config: ConfigService<AppConfig, true>) {
    const windowMs = config.get('rateLimitWindowMs', { infer: true });
    const make = (limit: number) =>
      new FixedWindowRateLimiter({ limit, windowMs });
    this.limiters = {
      create: make(config.get('rateLimitCreateMax', { infer: true })),
      lookup: make(config.get('rateLimitLookupMax', { infer: true })),
      ws: make(config.get('rateLimitWsMax', { infer: true })),
    };
  }

  hit(bucket: RateLimitBucket, clientKey: string): RateLimitResult {
    return this.limiters[bucket].hit(clientKey);
  }
}
