import type { IncomingMessage } from 'http';

/** Collapses IPv4-mapped IPv6 (`::ffff:1.2.3.4`) so HTTP and WS keys agree. */
export function normalizeIp(ip: string | undefined | null): string {
  const value = ip?.trim();
  if (!value) {
    return 'unknown';
  }
  return value.startsWith('::ffff:') && value.includes('.')
    ? value.slice('::ffff:'.length)
    : value;
}

/** Express request: `req.ip` already honours the app's `trust proxy` setting. */
export function clientIpFromRequest(req: {
  ip?: string;
  socket?: { remoteAddress?: string };
}): string {
  return normalizeIp(req.ip ?? req.socket?.remoteAddress);
}

/**
 * Raw upgrade request. With `trustProxy`, mirrors Express `trust proxy = 1`:
 * use the hop appended by the single trusted proxy (the right-most
 * `X-Forwarded-For` entry), never the client-controlled left-most one.
 */
export function clientIpFromUpgrade(
  req: Pick<IncomingMessage, 'headers' | 'socket'>,
  trustProxy: boolean,
): string {
  if (trustProxy) {
    const header = req.headers['x-forwarded-for'];
    const raw = Array.isArray(header) ? header.join(',') : header;
    const hops = (raw ?? '')
      .split(',')
      .map((hop) => hop.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      return normalizeIp(hops[hops.length - 1]);
    }
  }
  return normalizeIp(req.socket?.remoteAddress);
}
