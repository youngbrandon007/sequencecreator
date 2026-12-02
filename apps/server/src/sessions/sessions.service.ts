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
import type { UpdateSessionDto } from './dto/update-session.dto';
import type {
  SessionResponseDto,
  ViewSessionResponseDto,
} from './dto/session-response.dto';
import { JoinCodeService } from './join-code.service';

type SessionRow = {
  code: string;
  viewCode: string;
  title: string | null;
  createdAt: Date;
  lastActiveAt: Date;
};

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
    const viewCode = await this.joinCodes.generateUnique([code]);
    const session = await this.prisma.session.create({
      data: {
        code,
        viewCode,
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

  async update(
    code: string,
    dto: UpdateSessionDto,
  ): Promise<SessionResponseDto> {
    const title =
      dto.title === undefined ? undefined : dto.title.trim() || null;
    try {
      const session = await this.prisma.session.update({
        where: { code },
        data: {
          ...(title !== undefined ? { title } : {}),
          lastActiveAt: new Date(),
        },
      });
      return this.toDto(session);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2025'
      ) {
        throw new NotFoundException(`Session ${code} not found`);
      }
      throw err;
    }
  }

  async findView(viewCode: string): Promise<ViewSessionResponseDto> {
    const session = await this.prisma.session.findUnique({
      where: { viewCode },
    });
    if (!session) {
      throw new NotFoundException(`Display ${viewCode} not found`);
    }
    return this.toViewDto(session);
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

  /**
   * Resolves either an edit code or a view code to the room's edit `code`
   * (Yjs persistence and in-memory rooms are keyed by edit code).
   */
  async resolveRoomCode(token: string): Promise<string> {
    const session = await this.prisma.session.findFirst({
      where: { OR: [{ code: token }, { viewCode: token }] },
      select: { code: true },
    });
    if (!session) {
      throw new NotFoundException(`Session ${token} not found`);
    }
    return session.code;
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

  private toDto(session: SessionRow): SessionResponseDto {
    return {
      code: session.code,
      viewCode: session.viewCode,
      title: session.title,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt,
    };
  }

  private toViewDto(session: SessionRow): ViewSessionResponseDto {
    return {
      viewCode: session.viewCode,
      title: session.title,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt,
    };
  }
}
