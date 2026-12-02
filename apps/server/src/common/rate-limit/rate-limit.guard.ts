import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { clientIpFromRequest } from './client-ip';
import { RateLimitService, type RateLimitBucket } from './rate-limit.service';

const RATE_LIMIT_BUCKET = 'rateLimitBucket';

export const RateLimit = (bucket: RateLimitBucket) =>
  SetMetadata(RATE_LIMIT_BUCKET, bucket);

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limits: RateLimitService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const bucket = this.reflector.getAllAndOverride<
      RateLimitBucket | undefined
    >(RATE_LIMIT_BUCKET, [context.getHandler(), context.getClass()]);
    if (!bucket) {
      return true;
    }

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const result = this.limits.hit(bucket, clientIpFromRequest(req));

    res.setHeader('RateLimit-Limit', String(result.limit));
    res.setHeader('RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      res.setHeader(
        'Retry-After',
        String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))),
      );
      throw new HttpException(
        'Too many requests, please slow down.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
