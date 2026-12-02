import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as Y from 'yjs';
import type { AppConfig } from '../config/configuration';
import { CompactionService } from './compaction.service';
import type { PrismaService } from './prisma.service';
import { YdocStoreService } from './ydoc-store.service';

const CODE = 'ABC234';
const tick = () => new Promise((resolve) => setImmediate(resolve));
const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError(code, {
    code,
    clientVersion: Prisma.prismaVersion.client,
  });

describe('YdocStoreService write queue', () => {
  let log: string[];
  let finishCompaction: (() => void) | null;
  let snapshots: Uint8Array[];
  let store: YdocStoreService;
  let nextCreateError: Error | null;
  let transactionError: Error | null;
  let logError: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    logError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    log = [];
    snapshots = [];
    finishCompaction = null;
    nextCreateError = null;
    transactionError = null;

    const prisma = {
      yUpdate: {
        create: jest.fn(() => {
          if (nextCreateError) {
            const err = nextCreateError;
            nextCreateError = null;
            return Promise.reject(err);
          }
          log.push('create');
          return Promise.resolve();
        }),
        count: jest.fn(() => Promise.resolve(0)),
        deleteMany: jest.fn(() => 'deleteMany'),
      },
      session: { update: jest.fn(() => Promise.resolve()) },
      ySnapshot: {
        upsert: jest.fn((args: { create: { data: Buffer } }) => {
          snapshots.push(new Uint8Array(args.create.data));
          return 'upsert';
        }),
      },
      $transaction: jest.fn(() =>
        transactionError
          ? Promise.reject(transactionError)
          : new Promise<void>((resolve) => {
              log.push('compact:start');
              finishCompaction = () => {
                log.push('compact:end');
                resolve();
              };
            }),
      ),
    } as unknown as PrismaService;

    const config = {
      get: (key: keyof AppConfig) =>
        ({ compactEveryNUpdates: 100, maxDocBytes: 10 * 1024 * 1024 })[
          key as 'compactEveryNUpdates' | 'maxDocBytes'
        ],
    } as unknown as ConfigService<AppConfig, true>;

    store = new YdocStoreService(prisma, new CompactionService(prisma), config);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('holds updates made during compaction until the snapshot commits', async () => {
    const doc = new Y.Doc();
    store.bindPersistence(CODE, doc);

    const saving = store.saveSnapshot(CODE, doc);
    await tick();
    expect(log).toEqual(['compact:start']);

    doc.getMap('m').set('late', 1);
    await tick();
    // Inserting now would let the pending deleteMany wipe this update.
    expect(log).toEqual(['compact:start']);

    finishCompaction!();
    await saving;
    await store.flush(CODE);
    expect(log).toEqual(['compact:start', 'compact:end', 'create']);

    const restored = new Y.Doc();
    Y.applyUpdate(restored, snapshots[0]);
    expect(restored.getMap('m').has('late')).toBe(false);
  });

  it('snapshots only after earlier pending updates are written', async () => {
    const doc = new Y.Doc();
    store.bindPersistence(CODE, doc);

    doc.getMap('m').set('early', 1);
    const saving = store.saveSnapshot(CODE, doc);
    await tick();
    expect(log).toEqual(['create', 'compact:start']);

    finishCompaction!();
    await saving;
    const restored = new Y.Doc();
    Y.applyUpdate(restored, snapshots[0]);
    expect(restored.getMap('m').get('early')).toBe(1);
  });

  it('keeps the queue moving after a failed write', async () => {
    const doc = new Y.Doc();
    store.bindPersistence(CODE, doc);

    nextCreateError = new Error('disk full');
    doc.getMap('m').set('lost', 1);
    doc.getMap('m').set('kept', 1);
    const saving = store.saveSnapshot(CODE, doc);
    await tick();
    finishCompaction!();
    await saving;

    expect(log).toEqual(['create', 'compact:start', 'compact:end']);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('drops writes for a session deleted while they were queued', async () => {
    const doc = new Y.Doc();
    store.bindPersistence(CODE, doc);

    nextCreateError = prismaError('P2003');
    doc.getMap('m').set('after-delete', 1);
    transactionError = prismaError('P2003');
    await expect(store.saveSnapshot(CODE, doc)).resolves.toBeUndefined();
    await store.flush(CODE);

    expect(logError).not.toHaveBeenCalled();
  });

  it('still surfaces unexpected snapshot failures', async () => {
    transactionError = new Error('database is locked');
    await expect(store.saveSnapshot(CODE, new Y.Doc())).rejects.toThrow(
      'database is locked',
    );
  });
});
