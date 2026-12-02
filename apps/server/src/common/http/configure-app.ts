import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'fs';
import type { Server } from 'http';
import { isAbsolute, join, resolve, sep } from 'path';
import type { AppConfig } from '../../config/configuration';
import { parseCorsOrigin } from './cors';

const SPA_EXCLUDED_PREFIXES = ['/api', '/yjs', '/health'];
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

/** App routes get `index.html`; backend routes and missing build assets 404. */
export function isSpaFallbackPath(path: string): boolean {
  if (path.startsWith('/assets/')) {
    return false;
  }
  return !SPA_EXCLUDED_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function resolveStaticDir(raw: string, cwd = process.cwd()): string {
  return isAbsolute(raw) ? raw : resolve(cwd, raw);
}

function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
}

function serveSpa(app: NestExpressApplication, root: string): void {
  const indexHtml = join(root, 'index.html');
  if (!existsSync(indexHtml)) {
    throw new Error(`STATIC_DIR ${root} does not contain index.html`);
  }
  const assetsDir = join(root, 'assets') + sep;

  app.useStaticAssets(root, {
    setHeaders: (res: Response, filePath: string) => {
      res.setHeader(
        'Cache-Control',
        filePath.startsWith(assetsDir) ? IMMUTABLE_CACHE : 'no-cache',
      );
    },
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      (req.method !== 'GET' && req.method !== 'HEAD') ||
      !isSpaFallbackPath(req.path)
    ) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml, (err?: Error) => {
      if (err) {
        next(err);
      }
    });
  });
}

/** Shared by `main.ts` and e2e tests so both exercise the production setup. */
export function configureApp(
  app: NestExpressApplication,
  options: { defaultStaticDir: string },
): void {
  const config = app.get(ConfigService<AppConfig, true>);
  const logger = new Logger('Bootstrap');

  app.disable('x-powered-by');
  if (config.get('trustProxy', { infer: true })) {
    app.set('trust proxy', 1);
  }
  app.use(securityHeaders);
  app.useBodyParser('json', { limit: '100kb' });

  // Must outlive common reverse-proxy idle timeouts (often 60s).
  const httpServer: Server = app.getHttpServer();
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;

  const staticDir = config.get('staticDir', { infer: true });
  if (staticDir) {
    const root = resolveStaticDir(staticDir);
    serveSpa(app, root);
    logger.log(`Serving web app from ${root}`);
  } else {
    app.useStaticAssets(options.defaultStaticDir);
  }

  app.enableCors({
    origin: parseCorsOrigin(config.get('corsOrigin', { infer: true })),
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
}
