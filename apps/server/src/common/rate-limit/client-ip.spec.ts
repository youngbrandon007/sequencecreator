import type { IncomingMessage } from 'http';
import {
  clientIpFromRequest,
  clientIpFromUpgrade,
  normalizeIp,
} from './client-ip';

function upgrade(
  remoteAddress: string | undefined,
  forwardedFor?: string | string[],
): Pick<IncomingMessage, 'headers' | 'socket'> {
  return {
    headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
    socket: { remoteAddress } as IncomingMessage['socket'],
  };
}

describe('client IP extraction', () => {
  it('normalizes IPv4-mapped IPv6 and blanks', () => {
    expect(normalizeIp('::ffff:10.0.0.1')).toBe('10.0.0.1');
    expect(normalizeIp('::1')).toBe('::1');
    expect(normalizeIp(undefined)).toBe('unknown');
    expect(normalizeIp('  ')).toBe('unknown');
  });

  it('prefers Express req.ip and falls back to the socket', () => {
    expect(
      clientIpFromRequest({
        ip: '::ffff:1.2.3.4',
        socket: { remoteAddress: '9.9.9.9' },
      }),
    ).toBe('1.2.3.4');
    expect(clientIpFromRequest({ socket: { remoteAddress: '9.9.9.9' } })).toBe(
      '9.9.9.9',
    );
  });

  it('ignores X-Forwarded-For unless the proxy is trusted', () => {
    const req = upgrade('::ffff:127.0.0.1', '6.6.6.6, 203.0.113.7');
    expect(clientIpFromUpgrade(req, false)).toBe('127.0.0.1');
  });

  it('uses the hop appended by the trusted proxy (right-most)', () => {
    expect(
      clientIpFromUpgrade(upgrade('10.0.0.2', '6.6.6.6, 203.0.113.7'), true),
    ).toBe('203.0.113.7');
    expect(
      clientIpFromUpgrade(
        upgrade('10.0.0.2', ['6.6.6.6', '203.0.113.8']),
        true,
      ),
    ).toBe('203.0.113.8');
  });

  it('falls back to the socket when a trusted proxy sent no header', () => {
    expect(clientIpFromUpgrade(upgrade('10.0.0.2'), true)).toBe('10.0.0.2');
  });
});
