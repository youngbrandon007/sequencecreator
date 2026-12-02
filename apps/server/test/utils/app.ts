import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { join } from 'path';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/common/http/configure-app';

/** Sets env vars for the next app and restores the previous values. */
export class EnvOverride {
  private readonly saved = new Map<string, string | undefined>();

  set(vars: Record<string, string>): void {
    for (const [key, value] of Object.entries(vars)) {
      if (!this.saved.has(key)) {
        this.saved.set(key, process.env[key]);
      }
      process.env[key] = value;
    }
  }

  restore(): void {
    for (const [key, value] of this.saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    this.saved.clear();
  }
}

/** Builds the app exactly like `main.ts` (minus `listen`). */
export async function createTestApp(): Promise<NestExpressApplication> {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleFixture.createNestApplication<NestExpressApplication>();
  configureApp(app, {
    defaultStaticDir: join(__dirname, '..', '..', 'public'),
  });
  await app.init();
  return app;
}
