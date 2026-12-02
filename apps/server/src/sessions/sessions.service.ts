import {
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RoomService } from '../collaboration/room.service';
import { PrismaService } from '../persistence/prisma.service';
import type { CreateSessionDto } from './dto/create-session.dto';
import type { SessionResponseDto } from './dto/session-response.dto';
import { JoinCodeService } from './join-code.service';

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly joinCodes: JoinCodeService,
    @Inject(forwardRef(() => RoomService))
    private readonly rooms: RoomService,
  ) {}

  async create(dto: CreateSessionDto): Promise<SessionResponseDto> {
    const code = await this.joinCodes.generateUnique();
    const session = await this.prisma.session.create({
      data: {
        code,
        title: dto.title?.trim() || null,
      },
    });
    return this.toDto(session);
  }

  async findOne(code: string): Promise<SessionResponseDto> {
    const session = await this.prisma.session.findUnique({ where: { code } });
    if (!session) {
      throw new NotFoundException(`Session ${code} not found`);
    }
    return this.toDto(session);
  }

  async assertExists(code: string): Promise<void> {
    const session = await this.prisma.session.findUnique({
      where: { code },
      select: { code: true },
    });
    if (!session) {
      throw new NotFoundException(`Session ${code} not found`);
    }
  }

  async remove(code: string): Promise<void> {
    try {
      // Delete first so a reconnect racing this call fails `assertExists`
      // instead of reloading a room for a session that is going away.
      await this.prisma.session.delete({ where: { code } });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2025'
      ) {
        this.rooms.dispose(code);
        throw new NotFoundException(`Session ${code} not found`);
      }
      throw err;
    }
    this.rooms.dispose(code);
  }

  private toDto(session: {
    code: string;
    title: string | null;
    createdAt: Date;
    lastActiveAt: Date;
  }): SessionResponseDto {
    return {
      code: session.code,
      title: session.title,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt,
    };
  }
}
