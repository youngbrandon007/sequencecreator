import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import {
  AdminTokenGuard,
  extractAdminToken,
  tokensMatch,
} from './admin-token.guard';

function guardWith(adminToken: string): AdminTokenGuard {
  const config = {
    get: () => adminToken,
  } as unknown as ConfigService<AppConfig, true>;
  return new AdminTokenGuard(config);
}

function contextWith(headers: Record<string, string>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as unknown as ExecutionContext;
}

describe('AdminTokenGuard', () => {
  it('extracts x-admin-token or a Bearer token', () => {
    expect(extractAdminToken({ 'x-admin-token': ' s3cret ' })).toBe('s3cret');
    expect(extractAdminToken({ authorization: 'Bearer s3cret' })).toBe(
      's3cret',
    );
    expect(extractAdminToken({ authorization: 'bearer   s3cret' })).toBe(
      's3cret',
    );
    expect(extractAdminToken({ authorization: 'Basic abc' })).toBeUndefined();
    expect(extractAdminToken({})).toBeUndefined();
  });

  it('compares tokens of any length safely', () => {
    expect(tokensMatch('abc', 'abc')).toBe(true);
    expect(tokensMatch('abc', 'abcd')).toBe(false);
    expect(tokensMatch('', 'abc')).toBe(false);
  });

  it('is a no-op when ADMIN_TOKEN is unset', () => {
    expect(guardWith('').canActivate(contextWith({}))).toBe(true);
  });

  it('requires a matching token when ADMIN_TOKEN is set', () => {
    const guard = guardWith('s3cret');
    expect(() => guard.canActivate(contextWith({}))).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      guard.canActivate(contextWith({ 'x-admin-token': 'nope' })),
    ).toThrow(ForbiddenException);
    expect(
      guard.canActivate(contextWith({ authorization: 'Bearer s3cret' })),
    ).toBe(true);
  });
});
