import { EventEmitter } from 'events';
import type { WebSocket } from 'ws';
import * as Y from 'yjs';
import type { YdocStoreService } from '../../src/persistence/ydoc-store.service';

/** Minimal `ws` stand-in for unit tests. */
export class FakeWebSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  readonly sent: Uint8Array[] = [];
  readonly send = jest.fn((data: Uint8Array) => {
    this.sent.push(data);
  });
  readonly close = jest.fn(() => {
    this.readyState = 3;
  });

  asWs(): WebSocket {
    return this as unknown as WebSocket;
  }
}

export function fakeYdocStore() {
  return {
    loadDoc: jest.fn(() => Promise.resolve(new Y.Doc())),
    bindPersistence: jest.fn(() => () => undefined),
    saveSnapshot: jest.fn(() => Promise.resolve()),
  };
}

export function asYdocStore(
  store: ReturnType<typeof fakeYdocStore>,
): YdocStoreService {
  return store as unknown as YdocStoreService;
}
