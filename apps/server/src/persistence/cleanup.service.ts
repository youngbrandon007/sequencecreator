import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { RoomService } from '../collaboration/room.service';
import type { AppConfig } from '../config/configuration';
import { PrismaService } from './prisma.service';

/** Keeps `IN (...)` lists well under SQLite's bound-parameter limit. */
const DELETE_BATCH_SIZE = 500;

@Injectable()
export class CleanupService {
  private readonly logger = new Logger(CleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rooms: RoomService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeIdleSessions(): Promise<number> {
    const days = this.config.get('idleTtlDays', { infer: true });
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const expired = await this.prisma.session.findMany({
      where: { lastActiveAt: { lt: cutoff } },
      select: { code: true },
    });

    let purged = 0;
    for (let i = 0; i < expired.length; i += DELETE_BATCH_SIZE) {
      const codes = expired
        .slice(i, i + DELETE_BATCH_SIZE)
        .map((session) => session.code);
      const result = await this.prisma.session.deleteMany({
        where: { code: { in: codes }, lastActiveAt: { lt: cutoff } },
      });
      purged += result.count;
      // Close sockets after the rows are gone so a racing reconnect is refused
      // instead of reloading a room for a deleted session.
      for (const code of codes) {
        this.rooms.dispose(code);
      }
    }

    if (purged > 0) {
      this.logger.log(
        `Purged ${purged} idle session(s) older than ${days} day(s)`,
      );
    }
    return purged;
  }
}
