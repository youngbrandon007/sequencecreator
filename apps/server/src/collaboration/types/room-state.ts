import type { Awareness } from 'y-protocols/awareness';
import type { WebSocket } from 'ws';
import type * as Y from 'yjs';

export type RoomState = {
  code: string;
  doc: Y.Doc;
  awareness: Awareness;
  conns: Map<WebSocket, Set<number>>;
  /**
   * Encoded state size at load plus every update since; an upper bound on the
   * real size (deletes are not subtracted), refreshed when a limit is hit.
   */
  approxDocBytes: number;
  unbindPersistence: () => void;
  unbindBroadcast: () => void;
};
