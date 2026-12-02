import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RoomService } from '../collaboration/room.service';
import type { PrismaService } from '../persistence/prisma.service';
import type { JoinCodeService } from './join-code.service';
import { SessionsService } from './sessions.service';

describe('SessionsService.remove', () => {
  let deleteSession: jest.Mock;
  let dispose: jest.Mock;
  let service: SessionsService;

  beforeEach(() => {
    deleteSession = jest.fn();
    dispose = jest.fn();
    service = new SessionsService(
      { session: { delete: deleteSession } } as unknown as PrismaService,
      {} as JoinCodeService,
      { dispose } as unknown as RoomService,
    );
  });

  it('deletes the row, then closes the live room', async () => {
    deleteSession.mockResolvedValue({});
    await service.remove('ABC234');
    expect(deleteSession).toHaveBeenCalledWith({ where: { code: 'ABC234' } });
    expect(dispose).toHaveBeenCalledWith('ABC234');
    expect(deleteSession.mock.invocationCallOrder[0]).toBeLessThan(
      dispose.mock.invocationCallOrder[0],
    );
  });

  it('maps P2025 (record not found) to 404', async () => {
    deleteSession.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError(
        'Record to delete does not exist.',
        {
          code: 'P2025',
          clientVersion: Prisma.prismaVersion.client,
        },
      ),
    );
    await expect(service.remove('ABC234')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rethrows unexpected database errors and keeps the room open', async () => {
    const boom = new Error('database is locked');
    deleteSession.mockRejectedValue(boom);
    await expect(service.remove('ABC234')).rejects.toBe(boom);
    expect(dispose).not.toHaveBeenCalled();
  });
});
