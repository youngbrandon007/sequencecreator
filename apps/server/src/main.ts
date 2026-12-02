import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import { AppModule } from './app.module';
import { configureApp } from './common/http/configure-app';
import type { AppConfig } from './config/configuration';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Live WebSocket sockets would otherwise keep server.close() pending.
    forceCloseConnections: true,
  });
  const config = app.get(ConfigService<AppConfig, true>);
  const logger = new Logger('Bootstrap');

  app.enableShutdownHooks();

  configureApp(app, { defaultStaticDir: join(__dirname, '..', 'public') });

  const port = config.get('port', { infer: true });
  await app.listen(port);
  logger.log(`Sequence Creator server listening on http://localhost:${port}`);
  logger.log(`Web UI: http://localhost:${port}/`);
  logger.log(`Yjs WebSocket endpoint: ws://localhost:${port}/yjs/:code`);
}

void bootstrap();
