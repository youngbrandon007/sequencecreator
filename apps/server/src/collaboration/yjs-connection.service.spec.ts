import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  FakeWebSocket,
  asYdocStore,
  fakeYdocStore,
} from '../../test/utils/fakes';
import type { AppConfig } from '../config/configuration';
import { RoomService } from './room.service';
import type { RoomState } from './types/room-state';
import {
  CLOSE_TOO_LARGE,
  MAX_AWARENESS_BYTES,
  YjsConnectionService,
} from './yjs-connection.service';

const MAX_DOC_BYTES = 1024;

function updateMessage(text: string): Buffer {
  const source = new Y.Doc();
  source.getText('t').insert(0, text);
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(source));
  return Buffer.from(encoding.toUint8Array(encoder));
}

function awarenessMessage(bytes: number): Buffer {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarUint8Array(encoder, new Uint8Array(bytes));
  return Buffer.from(encoding.toUint8Array(encoder));
}

describe('YjsConnectionService limits', () => {
  let rooms: RoomService;
  let connections: YjsConnectionService;
  let room: RoomState;
  let ws: FakeWebSocket;

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    rooms = new RoomService(asYdocStore(fakeYdocStore()));
    const config = {
      get: () => MAX_DOC_BYTES,
    } as unknown as ConfigService<AppConfig, true>;
    connections = new YjsConnectionService(rooms, config);
    room = await rooms.getOrLoad('ABC234');
    ws = new FakeWebSocket();
    connections.attach(ws.asWs(), room);
  });

  afterEach(async () => {
    // Awareness keeps an interval alive until the room is destroyed.
    await rooms.onModuleDestroy();
    jest.restoreAllMocks();
  });

  it('applies updates that fit under maxDocBytes', () => {
    ws.emit('message', updateMessage('hello'));
    expect(room.doc.getText('t').toJSON()).toBe('hello');
    expect(ws.close).not.toHaveBeenCalled();
  });

  it('rejects an update that would exceed maxDocBytes with 1009', () => {
    ws.emit('message', updateMessage('x'.repeat(MAX_DOC_BYTES * 2)));
    expect(ws.close).toHaveBeenCalledWith(
      CLOSE_TOO_LARGE,
      'document too large',
    );
    expect(room.doc.getText('t').length).toBe(0);
    expect(room.conns.has(ws.asWs())).toBe(false);
  });

  it('re-measures before rejecting when the running estimate is stale', () => {
    room.approxDocBytes = MAX_DOC_BYTES * 10;
    ws.emit('message', updateMessage('fits'));
    expect(ws.close).not.toHaveBeenCalled();
    expect(room.doc.getText('t').toJSON()).toBe('fits');
    expect(room.approxDocBytes).toBeLessThan(MAX_DOC_BYTES);
  });

  it('closes connections sending oversized awareness updates', () => {
    ws.emit('message', awarenessMessage(MAX_AWARENESS_BYTES + 1));
    expect(ws.close).toHaveBeenCalledWith(
      CLOSE_TOO_LARGE,
      'awareness too large',
    );
  });
});
