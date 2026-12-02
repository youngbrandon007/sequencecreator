export type AppConfig = {
  port: number;
  corsOrigin: string;
  joinCodeLength: number;
  idleTtlDays: number;
  compactEveryNUpdates: number;
  /** Built web app to serve with SPA fallback; empty keeps the demo `public/`. */
  staticDir: string;
  trustProxy: boolean;
  /** When set, `DELETE /api/sessions/:code` requires this token. */
  adminToken: string;
  maxDocBytes: number;
  maxWsPayloadBytes: number;
  rateLimitWindowMs: number;
  rateLimitCreateMax: number;
  rateLimitLookupMax: number;
  rateLimitWsMax: number;
};

export function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
): number {
  const value = Number.parseInt(raw?.trim() ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export default (): AppConfig => ({
  port: parsePositiveInt(process.env.PORT, 3001),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  joinCodeLength: parsePositiveInt(process.env.JOIN_CODE_LENGTH, 6),
  idleTtlDays: parsePositiveInt(process.env.IDLE_TTL_DAYS, 60),
  compactEveryNUpdates: parsePositiveInt(
    process.env.COMPACT_EVERY_N_UPDATES,
    100,
  ),
  staticDir: process.env.STATIC_DIR?.trim() || '',
  trustProxy: process.env.TRUST_PROXY === 'true',
  adminToken: process.env.ADMIN_TOKEN?.trim() || '',
  maxDocBytes: parsePositiveInt(process.env.MAX_DOC_BYTES, 10 * 1024 * 1024),
  maxWsPayloadBytes: parsePositiveInt(
    process.env.MAX_WS_PAYLOAD_BYTES,
    5 * 1024 * 1024,
  ),
  rateLimitWindowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60_000),
  rateLimitCreateMax: parsePositiveInt(process.env.RATE_LIMIT_CREATE_MAX, 20),
  rateLimitLookupMax: parsePositiveInt(process.env.RATE_LIMIT_LOOKUP_MAX, 60),
  rateLimitWsMax: parsePositiveInt(process.env.RATE_LIMIT_WS_MAX, 60),
});
