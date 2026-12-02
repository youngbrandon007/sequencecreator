import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  FakeWebSocket,
  asYdocStore,
  fakeYdocStore,
} from '../../test/utils/fakes';
import { RoomService } from '../collaboration/room.service';
import type { AppConfig } from '../config/configuration';
import { CleanupService } from './cleanup.service';
import type { PrismaService } from './prisma.service';

describe('CleanupService', () => {
  const config = {
    get: () => 60,
  } as unknown as ConfigService<AppConfig, true>;

  let prisma: {
    session: { findMany: jest.Mock; deleteMany: jest.Mock };
  };
  let rooms: RoomService;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    prisma = {
      session: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ code: 'IDLE22' }, { code: 'IDLE33' }]),
        deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    rooms = new RoomService(asYdocStore(fakeYdocStore()));
  });

  afterEach(async () => {
    // Awareness keeps an interval alive until the room is destroyed.
    await rooms.onModuleDestroy();
    jest.restoreAllMocks();
  });

  function service(): CleanupService {
    return new CleanupService(
      prisma as unknown as PrismaService,
      rooms,
      config,
    );
  }

  it('deletes expired sessions and closes their live rooms', async () => {
    const idleRoom = await rooms.getOrLoad('IDLE22');
    const idleSocket = new FakeWebSocket();
    idleRoom.conns.set(idleSocket.asWs(), new Set());
    const activeRoom = await rooms.getOrLoad('LIVE44');
    const activeSocket = new FakeWebSocket();
    activeRoom.conns.set(activeSocket.asWs(), new Set());
    const dispose = jest.spyOn(rooms, 'dispose');

    const purged = await service().purgeIdleSessions();

    expect(purged).toBe(2);
    const [{ where }] = prisma.session.deleteMany.mock.calls[0] as [
      { where: { code: { in: string[] }; lastActiveAt: { lt: Date } } },
    ];
    expect(where.code.in).toEqual(['IDLE22', 'IDLE33']);
    expect(where.lastActiveAt.lt).toBeInstanceOf(Date);
    expect(dispose.mock.calls.map(([code]) => code)).toEqual([
      'IDLE22',
      'IDLE33',
    ]);
    // Rows go first so a racing reconnect is refused rather than reloaded.
    expect(prisma.session.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      dispose.mock.invocationCallOrder[0],
    );

    expect(idleSocket.close).toHaveBeenCalledWith(1000, 'session deleted');
    expect(rooms.get('IDLE22')).toBeUndefined();
    expect(activeSocket.close).not.toHaveBeenCalled();
    expect(rooms.get('LIVE44')).toBe(activeRoom);
  });

  it('does nothing when no session is idle', async () => {
    prisma.session.findMany.mockResolvedValue([]);
    await expect(service().purgeIdleSessions()).resolves.toBe(0);
    expect(prisma.session.deleteMany).not.toHaveBeenCalled();
  });
});
