import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { RoomService } from '../collaboration/room.service';
import { PrismaService } from '../persistence/prisma.service';

export type HealthResponse = {
  status: 'ok';
  rooms: number;
  connections: number;
};

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rooms: RoomService,
  ) {}

  @Get()
  async check(): Promise<HealthResponse> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({ status: 'error' });
    }
    return {
      status: 'ok',
      rooms: this.rooms.roomCount(),
      connections: this.rooms.connectionCount(),
    };
  }
}
