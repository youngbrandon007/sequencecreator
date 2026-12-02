import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

// These PRAGMAs return a row, which `$executeRawUnsafe` rejects on SQLite.
const SQLITE_PRAGMAS = [
  'PRAGMA journal_mode = WAL;',
  'PRAGMA busy_timeout = 5000;',
  'PRAGMA foreign_keys = ON;',
];

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit(): Promise<void> {
    await this.$connect();
    if ((process.env.DATABASE_URL ?? '').startsWith('file:')) {
      await this.tuneSqlite();
    }
  }

  // Runs after every onModuleDestroy, so rooms can still snapshot on shutdown.
  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }

  private async tuneSqlite(): Promise<void> {
    for (const pragma of SQLITE_PRAGMAS) {
      try {
        await this.$queryRawUnsafe(pragma);
      } catch (err) {
        this.logger.warn(
          `${pragma} failed`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
  }
}
