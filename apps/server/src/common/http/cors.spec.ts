import {
  isWsOriginAllowed,
  parseCorsOrigin,
  trustedForwardedHost,
} from './cors';
import { isSpaFallbackPath, resolveStaticDir } from './configure-app';

describe('parseCorsOrigin', () => {
  it('treats * and empty as "any origin"', () => {
    expect(parseCorsOrigin('*')).toBe(true);
    expect(parseCorsOrigin('')).toBe(true);
    expect(parseCorsOrigin('https://a.test, *')).toBe(true);
  });

  it('splits and trims an allowlist', () => {
    expect(parseCorsOrigin(' https://a.test ,https://b.test,')).toEqual([
      'https://a.test',
      'https://b.test',
    ]);
  });
});

describe('isWsOriginAllowed', () => {
  const allow = ['https://app.test'];

  it('allows anything when CORS is open', () => {
    expect(isWsOriginAllowed(true, undefined, 'x')).toBe(true);
    expect(isWsOriginAllowed(true, 'https://evil.test', 'x')).toBe(true);
  });

  it('enforces the allowlist and rejects a missing Origin', () => {
    expect(isWsOriginAllowed(allow, 'https://app.test', 'api.test')).toBe(true);
    expect(isWsOriginAllowed(allow, 'https://evil.test', 'api.test')).toBe(
      false,
    );
    expect(isWsOriginAllowed(allow, undefined, 'api.test')).toBe(false);
    expect(isWsOriginAllowed(allow, 'not a url', 'api.test')).toBe(false);
  });

  it('allows same-origin pages served by this process', () => {
    expect(isWsOriginAllowed(allow, 'https://show.test', 'show.test')).toBe(
      true,
    );
    expect(
      isWsOriginAllowed(allow, 'http://localhost:3001', 'localhost:3001'),
    ).toBe(true);
    expect(
      isWsOriginAllowed(allow, 'http://localhost:3002', 'localhost:3001'),
    ).toBe(false);
    expect(
      isWsOriginAllowed(
        allow,
        'https://show.test',
        '127.0.0.1:3001',
        'show.test',
      ),
    ).toBe(true);
  });

  it('extracts right-most X-Forwarded-Host only when trustProxy is true', () => {
    expect(trustedForwardedHost('show.test', false)).toBeUndefined();
    expect(trustedForwardedHost('evil.test, show.test', true)).toBe(
      'show.test',
    );
  });
});

describe('SPA fallback paths', () => {
  it('falls back for app routes only', () => {
    expect(isSpaFallbackPath('/')).toBe(true);
    expect(isSpaFallbackPath('/s/ABC123/show')).toBe(true);
    expect(isSpaFallbackPath('/v/ABC123')).toBe(true);
    expect(isSpaFallbackPath('/v/ABC123/d')).toBe(true);
    expect(isSpaFallbackPath('/d/ABC123')).toBe(true);
    expect(isSpaFallbackPath('/healthy-snacks')).toBe(true);
    expect(isSpaFallbackPath('/api')).toBe(false);
    expect(isSpaFallbackPath('/api/sessions/ABC123')).toBe(false);
    expect(isSpaFallbackPath('/yjs/ABC123')).toBe(false);
    expect(isSpaFallbackPath('/health')).toBe(false);
    expect(isSpaFallbackPath('/assets/missing.js')).toBe(false);
  });

  it('resolves relative STATIC_DIR from the working directory', () => {
    expect(resolveStaticDir('../web/dist', '/srv/app/server')).toBe(
      '/srv/app/web/dist',
    );
    expect(resolveStaticDir('/var/www', '/srv')).toBe('/var/www');
  });
});
