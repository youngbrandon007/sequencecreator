/** `*` (or empty) reflects any origin; otherwise a comma-separated allowlist. */
export function parseCorsOrigin(raw: string): true | string[] {
  const origins = raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return origins.length === 0 || origins.includes('*') ? true : origins;
}

/**
 * WebSocket upgrades bypass CORS, so the Origin is checked by hand. Same-origin
 * pages (the single-process static app) are always allowed, including behind
 * a trusted reverse proxy that sets `X-Forwarded-Host`.
 */
export function isWsOriginAllowed(
  allowed: true | string[],
  origin: string | undefined,
  host: string | undefined,
  forwardedHost?: string,
): boolean {
  if (allowed === true) {
    return true;
  }
  if (!origin) {
    return false;
  }
  if (allowed.includes(origin)) {
    return true;
  }
  try {
    const originHost = new URL(origin).host;
    return (
      (!!host && originHost === host) ||
      (!!forwardedHost && originHost === forwardedHost)
    );
  } catch {
    return false;
  }
}

/** Right-most `X-Forwarded-Host` hop added by a single trusted reverse proxy. */
export function trustedForwardedHost(
  header: string | string[] | undefined,
  trustProxy: boolean,
): string | undefined {
  if (!trustProxy) {
    return undefined;
  }
  const raw = Array.isArray(header) ? header.join(',') : header;
  const hops = (raw ?? '')
    .split(',')
    .map((hop) => hop.trim())
    .filter(Boolean);
  return hops.length > 0 ? hops[hops.length - 1] : undefined;
}
