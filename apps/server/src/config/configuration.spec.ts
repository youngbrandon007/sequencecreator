import configuration, { parsePositiveInt } from './configuration';

const KEYS = [
  'PORT',
  'JOIN_CODE_LENGTH',
  'IDLE_TTL_DAYS',
  'COMPACT_EVERY_N_UPDATES',
  'STATIC_DIR',
  'TRUST_PROXY',
  'ADMIN_TOKEN',
  'MAX_DOC_BYTES',
  'MAX_WS_PAYLOAD_BYTES',
  'RATE_LIMIT_WINDOW_MS',
  'RATE_LIMIT_CREATE_MAX',
  'RATE_LIMIT_LOOKUP_MAX',
  'RATE_LIMIT_WS_MAX',
];

describe('configuration', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('parsePositiveInt falls back on missing, invalid, or non-positive input', () => {
    expect(parsePositiveInt(undefined, 7)).toBe(7);
    expect(parsePositiveInt('', 7)).toBe(7);
    expect(parsePositiveInt('abc', 7)).toBe(7);
    expect(parsePositiveInt('0', 7)).toBe(7);
    expect(parsePositiveInt('-5', 7)).toBe(7);
    expect(parsePositiveInt(' 42 ', 7)).toBe(42);
  });

  it('has permissive local-dev defaults for the production settings', () => {
    const config = configuration();
    expect(config.staticDir).toBe('');
    expect(config.trustProxy).toBe(false);
    expect(config.adminToken).toBe('');
    expect(config.maxDocBytes).toBe(10 * 1024 * 1024);
    expect(config.maxWsPayloadBytes).toBe(5 * 1024 * 1024);
    expect(config.rateLimitWindowMs).toBe(60_000);
    expect(config.rateLimitCreateMax).toBe(20);
    expect(config.rateLimitLookupMax).toBe(60);
    expect(config.rateLimitWsMax).toBe(60);
  });

  it('reads overrides from the environment and ignores empty numeric strings', () => {
    process.env.PORT = '';
    process.env.JOIN_CODE_LENGTH = '';
    process.env.IDLE_TTL_DAYS = '0';
    process.env.COMPACT_EVERY_N_UPDATES = 'abc';
    process.env.STATIC_DIR = ' ../web/dist ';
    process.env.TRUST_PROXY = 'true';
    process.env.ADMIN_TOKEN = ' tok ';
    process.env.RATE_LIMIT_CREATE_MAX = '3';
    const config = configuration();
    expect(config.port).toBe(3001);
    expect(config.joinCodeLength).toBe(6);
    expect(config.idleTtlDays).toBe(60);
    expect(config.compactEveryNUpdates).toBe(100);
    expect(config.staticDir).toBe('../web/dist');
    expect(config.trustProxy).toBe(true);
    expect(config.adminToken).toBe('tok');
    expect(config.rateLimitCreateMax).toBe(3);
  });
});
