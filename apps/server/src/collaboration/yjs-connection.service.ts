import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import {
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import type { RawData, WebSocket } from 'ws';
import * as Y from 'yjs';
import type { AppConfig } from '../config/configuration';
import { RoomService } from './room.service';
import type { RoomState } from './types/room-state';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_QUERY_AWARENESS = 3;

export const MAX_AWARENESS_BYTES = 64 * 1024;
/** WebSocket close code "Message Too Big". */
export const CLOSE_TOO_LARGE = 1009;
/** `Y.encodeStateAsUpdate` of an empty change (no structs, no deletes). */
const EMPTY_UPDATE_BYTES = 2;

@Injectable()
export class YjsConnectionService {
  private readonly logger = new Logger(YjsConnectionService.name);
  private readonly maxDocBytes: number;

  constructor(
    private readonly rooms: RoomService,
    config: ConfigService<AppConfig, true>,
  ) {
    this.maxDocBytes = config.get('maxDocBytes', { infer: true });
  }

  attach(ws: WebSocket, room: RoomState): void {
    room.conns.set(ws, new Set());

    const send = (data: Uint8Array) => {
      if (ws.readyState !== ws.OPEN) {
        return;
      }
      try {
        ws.send(data, { binary: true });
      } catch (err) {
        this.logger.warn(
          `Send failed for ${room.code}`,
          err instanceof Error ? err.message : String(err),
        );
        closeConn();
      }
    };

    let closed = false;
    const closeConn = (code?: number, reason?: string) => {
      if (closed) return;
      closed = true;
      ws.off('message', onMessage);
      ws.off('close', onClose);
      ws.off('error', onClose);
      this.rooms.removeConnection(room, ws);
      try {
        ws.close(code, reason);
      } catch {
        // ignore
      }
    };
    const onClose = () => closeConn();

    const onMessage = (raw: RawData) => {
      try {
        const data = toUint8Array(raw);
        const decoder = decoding.createDecoder(data);
        const messageType = decoding.readVarUint(decoder);

        switch (messageType) {
          case MESSAGE_SYNC: {
            const incoming = pendingUpdateBytes(decoder);
            if (incoming > 0 && this.wouldExceedDocLimit(room, incoming)) {
              this.logger.warn(
                `Rejected ${incoming}B update to ${room.code}: document exceeds ${this.maxDocBytes}B`,
              );
              closeConn(CLOSE_TOO_LARGE, 'document too large');
              return;
            }
            const encoder = encoding.createEncoder();
            encoding.writeVarUint(encoder, MESSAGE_SYNC);
            // Origin = this socket so room broadcast skips echoing back here.
            syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
            if (encoding.length(encoder) > 1) {
              send(encoding.toUint8Array(encoder));
            }
            break;
          }
          case MESSAGE_AWARENESS: {
            const update = decoding.readVarUint8Array(decoder);
            if (update.byteLength > MAX_AWARENESS_BYTES) {
              this.logger.warn(
                `Rejected ${update.byteLength}B awareness update in ${room.code}`,
              );
              closeConn(CLOSE_TOO_LARGE, 'awareness too large');
              return;
            }
            applyAwarenessUpdate(room.awareness, update, ws);
            break;
          }
          case MESSAGE_QUERY_AWARENESS: {
            const encoder = encoding.createEncoder();
            encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
            encoding.writeVarUint8Array(
              encoder,
              encodeAwarenessUpdate(room.awareness, [
                ...room.awareness.getStates().keys(),
              ]),
            );
            send(encoding.toUint8Array(encoder));
            break;
          }
          default:
            this.logger.warn(
              `Unknown yjs message type ${messageType} in ${room.code}`,
            );
        }
      } catch (err) {
        this.logger.warn(
          `Bad yjs message in ${room.code}`,
          err instanceof Error ? err.message : String(err),
        );
        closeConn();
      }
    };

    ws.on('message', onMessage);
    ws.on('close', onClose);
    ws.on('error', onClose);

    // Sync step 1
    {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(encoder, room.doc);
      send(encoding.toUint8Array(encoder));
    }

    // Current awareness states
    const awarenessStates = room.awareness.getStates();
    if (awarenessStates.size > 0) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        encodeAwarenessUpdate(room.awareness, [...awarenessStates.keys()]),
      );
      send(encoding.toUint8Array(encoder));
    }
  }

  /**
   * The running estimate only over-counts, so the exact (O(doc)) size is only
   * computed once the estimate crosses the limit.
   */
  private wouldExceedDocLimit(room: RoomState, incoming: number): boolean {
    if (room.approxDocBytes + incoming <= this.maxDocBytes) {
      return false;
    }
    room.approxDocBytes = Y.encodeStateAsUpdate(room.doc).byteLength;
    return room.approxDocBytes + incoming > this.maxDocBytes;
  }
}

/** Size of a sync step-2 / update payload; 0 for step 1 or empty updates. */
function pendingUpdateBytes(decoder: decoding.Decoder): number {
  const peek = decoding.clone(decoder);
  const syncType = decoding.readVarUint(peek);
  if (syncType === syncProtocol.messageYjsSyncStep1) {
    return 0;
  }
  const update = decoding.readVarUint8Array(peek);
  return update.byteLength > EMPTY_UPDATE_BYTES ? update.byteLength : 0;
}

function toUint8Array(raw: RawData): Uint8Array {
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  if (Array.isArray(raw)) {
    return new Uint8Array(Buffer.concat(raw));
  }
  return new Uint8Array(raw);
}
