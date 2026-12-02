import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import WebSocket from 'ws';
import type { SessionResponseDto } from '../src/sessions/dto/session-response.dto';
import { EnvOverride, createTestApp } from './utils/app';

type UpgradeResult = { status: number; headers: Record<string, unknown> };

/** Resolves with 101 when the socket opens (then closes it), else the HTTP status. */
function tryUpgrade(
  url: string,
  headers: Record<string, string> = {},
): Promise<UpgradeResult> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    let opened = false;
    ws.on('open', () => {
      opened = true;
      ws.close();
    });
    ws.on('close', () => {
      if (opened) resolve({ status: 101, headers: {} });
    });
    ws.on('unexpected-response', (req, res) => {
      resolve({ status: res.statusCode ?? 0, headers: res.headers });
      req.destroy();
    });
    ws.on('error', () => {
      // Follows unexpected-response / destroy; already resolved.
    });
  });
}

async function listen(app: NestExpressApplication): Promise<string> {
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  return `127.0.0.1:${port}`;
}

async function createSession(app: NestExpressApplication): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/api/sessions')
    .send({})
    .expect(201);
  return (res.body as SessionResponseDto).code;
}

describe('Deploy hardening (e2e)', () => {
  const env = new EnvOverride();
  let app: NestExpressApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    env.restore();
  });

  describe('rate limiting', () => {
    beforeEach(async () => {
      env.set({
        CORS_ORIGIN: '*',
        RATE_LIMIT_CREATE_MAX: '2',
        RATE_LIMIT_LOOKUP_MAX: '3',
        RATE_LIMIT_WS_MAX: '2',
      });
      app = await createTestApp();
    });

    it('returns 429 with Retry-After once session creation bursts', async () => {
      const server = app!.getHttpServer();
      await request(server).post('/api/sessions').send({}).expect(201);
      await request(server).post('/api/sessions').send({}).expect(201);
      const blocked = await request(server)
        .post('/api/sessions')
        .send({})
        .expect(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('throttles lookups and deletes together', async () => {
      const server = app!.getHttpServer();
      await request(server).get('/api/sessions/ZZZZZZ').expect(404);
      await request(server).get('/api/sessions/ZZZZZZ').expect(404);
      await request(server).delete('/api/sessions/ZZZZZZ').expect(404);
      await request(server).get('/api/sessions/ZZZZZZ').expect(429);
      await request(server).delete('/api/sessions/ZZZZZZ').expect(429);
      // Other buckets are independent.
      await request(server).post('/api/sessions').send({}).expect(201);
    });

    it('rejects WebSocket upgrade bursts with 429', async () => {
      const host = await listen(app!);
      const url = `ws://${host}/yjs/ZZZZZZ`;
      expect((await tryUpgrade(url)).status).toBe(404);
      expect((await tryUpgrade(url)).status).toBe(404);
      const blocked = await tryUpgrade(url);
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    });
  });

  describe('ADMIN_TOKEN', () => {
    beforeEach(async () => {
      env.set({ ADMIN_TOKEN: 'e2e-secret' });
      app = await createTestApp();
    });

    it('requires the token to delete a session', async () => {
      const server = app!.getHttpServer();
      const code = await createSession(app!);

      await request(server).delete(`/api/sessions/${code}`).expect(401);
      await request(server)
        .delete(`/api/sessions/${code}`)
        .set('x-admin-token', 'wrong')
        .expect(403);
      await request(server)
        .delete(`/api/sessions/${code}`)
        .set('Authorization', 'Bearer wrong')
        .expect(403);
      await request(server).get(`/api/sessions/${code}`).expect(200);

      await request(server)
        .delete(`/api/sessions/${code}`)
        .set('Authorization', 'Bearer e2e-secret')
        .expect(204);
      await request(server).get(`/api/sessions/${code}`).expect(404);
    });

    it('accepts the x-admin-token header', async () => {
      const code = await createSession(app!);
      await request(app!.getHttpServer())
        .delete(`/api/sessions/${code}`)
        .set('x-admin-token', 'e2e-secret')
        .expect(204);
    });
  });

  describe('STATIC_DIR single-process serving', () => {
    let dir: string;

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'sc-static-'));
      mkdirSync(join(dir, 'assets'));
      writeFileSync(
        join(dir, 'index.html'),
        '<!doctype html><title>spa-marker</title>',
      );
      writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1);');
    });

    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    beforeEach(async () => {
      env.set({ STATIC_DIR: dir });
      app = await createTestApp();
    });

    it('serves index.html for app routes with no-cache', async () => {
      const res = await request(app!.getHttpServer())
        .get('/s/ABC123/show')
        .expect(200)
        .expect('Content-Type', /text\/html/);
      expect(res.text).toContain('spa-marker');
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBe('same-origin');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['x-powered-by']).toBeUndefined();

      await request(app!.getHttpServer()).head('/s/ABC123/live').expect(200);
      const root = await request(app!.getHttpServer()).get('/').expect(200);
      expect(root.text).toContain('spa-marker');
      expect(root.headers['cache-control']).toBe('no-cache');
    });

    it('serves hashed assets as immutable and 404s missing ones', async () => {
      const asset = await request(app!.getHttpServer())
        .get('/assets/app-abc123.js')
        .expect(200);
      expect(asset.headers['cache-control']).toBe(
        'public, max-age=31536000, immutable',
      );

      const missing = await request(app!.getHttpServer())
        .get('/assets/missing.js')
        .expect(404);
      expect(missing.text).not.toContain('spa-marker');
    });

    it('leaves backend routes alone', async () => {
      const server = app!.getHttpServer();
      const api = await request(server)
        .get('/api/sessions/ZZZZZZ')
        .expect(404)
        .expect('Content-Type', /json/);
      expect(api.text).not.toContain('spa-marker');
      await request(server)
        .get('/health')
        .expect(200)
        .expect('Content-Type', /json/);
      await request(server).post('/s/ABC123/show').expect(404);
    });

    it('refuses to start without index.html', async () => {
      const empty = mkdtempSync(join(tmpdir(), 'sc-empty-'));
      await app!.close();
      app = undefined;
      env.set({ STATIC_DIR: empty });
      try {
        await expect(createTestApp()).rejects.toThrow(/index\.html/);
      } finally {
        rmSync(empty, { recursive: true, force: true });
      }
    });
  });

  describe('WebSocket Origin allowlist', () => {
    beforeEach(async () => {
      env.set({ CORS_ORIGIN: 'http://allowed.test' });
      app = await createTestApp();
    });

    it('only upgrades allowed or same-origin pages', async () => {
      const code = await createSession(app!);
      const host = await listen(app!);
      const url = `ws://${host}/yjs/${code}`;

      expect(
        (await tryUpgrade(url, { Origin: 'http://evil.test' })).status,
      ).toBe(403);
      expect((await tryUpgrade(url)).status).toBe(403);
      expect(
        (await tryUpgrade(url, { Origin: 'http://allowed.test' })).status,
      ).toBe(101);
      expect((await tryUpgrade(url, { Origin: `http://${host}` })).status).toBe(
        101,
      );
      // X-Forwarded-Host is ignored unless TRUST_PROXY=true.
      expect(
        (
          await tryUpgrade(url, {
            Origin: 'https://proxy.test',
            'X-Forwarded-Host': 'proxy.test',
          })
        ).status,
      ).toBe(403);
    });

    it('honors X-Forwarded-Host for same-origin checks when TRUST_PROXY=true', async () => {
      await app!.close();
      env.set({ CORS_ORIGIN: 'http://allowed.test', TRUST_PROXY: 'true' });
      app = await createTestApp();

      const code = await createSession(app);
      const host = await listen(app);
      const url = `ws://${host}/yjs/${code}`;

      expect(
        (
          await tryUpgrade(url, {
            Origin: 'https://proxy.test',
            'X-Forwarded-Host': 'proxy.test',
          })
        ).status,
      ).toBe(101);
    });
  });

  describe('HTTP limits', () => {
    beforeEach(async () => {
      app = await createTestApp();
    });

    it('rejects JSON bodies over 100kb', async () => {
      // Nest logs body-parser errors at error level; expected here.
      const logError = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      try {
        await request(app!.getHttpServer())
          .post('/api/sessions')
          .set('Content-Type', 'application/json')
          .send(JSON.stringify({ title: 'x'.repeat(200 * 1024) }))
          .expect(413);
      } finally {
        logError.mockRestore();
      }
    });

    it('rejects upgrades outside /yjs', async () => {
      const host = await listen(app!);
      expect((await tryUpgrade(`ws://${host}/other`)).status).toBe(404);
    });
  });
});
