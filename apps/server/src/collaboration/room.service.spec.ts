import { Logger } from '@nestjs/common';
import {
  FakeWebSocket,
  asYdocStore,
  fakeYdocStore,
} from '../../test/utils/fakes';
import { RoomService } from './room.service';

const CODE = 'ABC234';

describe('RoomService', () => {
  let store: ReturnType<typeof fakeYdocStore>;
  let rooms: RoomService;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    store = fakeYdocStore();
    rooms = new RoomService(asYdocStore(store));
  });

  afterEach(async () => {
    // Awareness keeps an interval alive until the room is destroyed.
    store.saveSnapshot.mockImplementation(() => Promise.resolve());
    await rooms.onModuleDestroy();
    jest.restoreAllMocks();
  });

  it('shares one load between concurrent callers', async () => {
    const [a, b] = await Promise.all([
      rooms.getOrLoad(CODE),
      rooms.getOrLoad(CODE),
    ]);
    expect(a).toBe(b);
    expect(store.loadDoc).toHaveBeenCalledTimes(1);
  });

  it('unloads an empty room after snapshotting it', async () => {
    const room = await rooms.getOrLoad(CODE);
    const destroy = jest.spyOn(room.doc, 'destroy');

    await rooms.releaseIfEmpty(CODE);

    expect(store.saveSnapshot).toHaveBeenCalledWith(CODE, room.doc);
    expect(destroy).toHaveBeenCalled();
    expect(rooms.get(CODE)).toBeUndefined();
  });

  it('keeps the room when a client reconnects while it is unloading', async () => {
    let finishSnapshot!: () => void;
    store.saveSnapshot.mockImplementation(
      () => new Promise<void>((resolve) => (finishSnapshot = resolve)),
    );
    const room = await rooms.getOrLoad(CODE);
    const destroy = jest.spyOn(room.doc, 'destroy');

    const unloading = rooms.releaseIfEmpty(CODE);
    // The reconnect lands mid-snapshot and must get the same live room.
    const rejoined = await rooms.getOrLoad(CODE);
    const ws = new FakeWebSocket();
    rejoined.conns.set(ws.asWs(), new Set());
    finishSnapshot();
    await unloading;

    expect(rejoined).toBe(room);
    expect(rooms.get(CODE)).toBe(room);
    expect(destroy).not.toHaveBeenCalled();
    expect(rooms.roomCount()).toBe(1);
    expect(rooms.connectionCount()).toBe(1);
  });

  it('dispose closes sockets and drops the room without persisting', async () => {
    const room = await rooms.getOrLoad(CODE);
    const ws = new FakeWebSocket();
    room.conns.set(ws.asWs(), new Set());

    rooms.dispose(CODE);

    expect(ws.close).toHaveBeenCalledWith(1000, 'session deleted');
    expect(store.saveSnapshot).not.toHaveBeenCalled();
    expect(rooms.get(CODE)).toBeUndefined();
    expect(rooms.roomCount()).toBe(0);
    expect(rooms.connectionCount()).toBe(0);
  });

  it('tracks an upper-bound doc size as updates arrive', async () => {
    const room = await rooms.getOrLoad(CODE);
    const before = room.approxDocBytes;
    room.doc.getText('t').insert(0, 'hello world');
    expect(room.approxDocBytes).toBeGreaterThan(before);
  });
});
