import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import type { AppConfig } from '../../config/configuration';

/** Reads `x-admin-token` or `Authorization: Bearer <token>`. */
export function extractAdminToken(
  headers: Request['headers'],
): string | undefined {
  const direct = headers['x-admin-token'];
  const fromHeader = Array.isArray(direct) ? direct[0] : direct;
  if (fromHeader?.trim()) {
    return fromHeader.trim();
  }
  const match = headers.authorization?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || undefined;
}

/** Hashing first gives equal-length buffers, so length is not leaked either. */
export function tokensMatch(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** No-op unless `ADMIN_TOKEN` is configured. */
@Injectable()
export class AdminTokenGuard implements CanActivate {
  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get('adminToken', { infer: true });
    if (!expected) {
      return true;
    }
    const req = context.switchToHttp().getRequest<Request>();
    const provided = extractAdminToken(req.headers);
    if (!provided) {
      throw new UnauthorizedException('Admin token required');
    }
    if (!tokensMatch(provided, expected)) {
      throw new ForbiddenException('Invalid admin token');
    }
    return true;
  }
}
