import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage, Server } from 'http';
import type { Duplex } from 'stream';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  isWsOriginAllowed,
  parseCorsOrigin,
  trustedForwardedHost,
} from '../common/http/cors';
import { clientIpFromUpgrade } from '../common/rate-limit/client-ip';
import { RateLimitService } from '../common/rate-limit/rate-limit.service';
import { isValidJoinCode, normalizeJoinCode } from '../common/utils/alphabet';
import type { AppConfig } from '../config/configuration';
import { SessionsService } from '../sessions/sessions.service';
import { RoomService } from './room.service';
import { YjsConnectionService } from './yjs-connection.service';

@Injectable()
export class YjsGateway implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(YjsGateway.name);
  private wss: WebSocketServer | null = null;
  private allowedOrigins: true | string[] = true;
  private upgradeHandler:
    ((req: IncomingMessage, socket: Duplex, head: Buffer) => void) | null =
    null;

  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly sessions: SessionsService,
    private readonly rooms: RoomService,
    private readonly connections: YjsConnectionService,
    private readonly rateLimits: RateLimitService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  private httpServer(): Server {
    return this.httpAdapterHost.httpAdapter.getHttpServer() as Server;
  }

  onModuleInit(): void {
    const httpServer = this.httpServer();
    this.allowedOrigins = parseCorsOrigin(
      this.config.get('corsOrigin', { infer: true }),
    );
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: this.config.get('maxWsPayloadBytes', { infer: true }),
    });

    this.upgradeHandler = (request, socket, head) => {
      void this.handleUpgrade(request, socket, head);
    };
    httpServer.on('upgrade', this.upgradeHandler);
    this.logger.log('Yjs WebSocket upgrade handler mounted at /yjs/:code');
  }

  onModuleDestroy(): void {
    const httpServer = this.httpServer();
    if (this.upgradeHandler) {
      httpServer.off('upgrade', this.upgradeHandler);
      this.upgradeHandler = null;
    }
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
  }

  private async handleUpgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> {
    // Guard against ECONNRESET while async lookup/room load runs before `ws`
    // attaches its own socket listeners.
    const onSocketError = () => socket.destroy();
    socket.on('error', onSocketError);
    try {
      const host = request.headers.host ?? 'localhost';
      const url = new URL(request.url ?? '/', `http://${host}`);
      const match = url.pathname.match(/^\/yjs\/([^/]+)\/?$/);
      if (!match) {
        // Nothing else handles upgrades; an unanswered socket would leak.
        this.reject(socket, 404, 'Not Found');
        return;
      }

      const trustProxy = this.config.get('trustProxy', { infer: true });
      const limit = this.rateLimits.hit(
        'ws',
        clientIpFromUpgrade(request, trustProxy),
      );
      if (!limit.allowed) {
        this.reject(socket, 429, 'Too Many Requests', {
          'Retry-After': String(
            Math.max(1, Math.ceil(limit.retryAfterMs / 1000)),
          ),
        });
        return;
      }

      if (
        !isWsOriginAllowed(
          this.allowedOrigins,
          request.headers.origin,
          request.headers.host,
          trustedForwardedHost(request.headers['x-forwarded-host'], trustProxy),
        )
      ) {
        this.reject(socket, 403, 'Forbidden');
        return;
      }

      const length = this.config.get('joinCodeLength', { infer: true });
      const code = normalizeJoinCode(match[1]);
      if (!isValidJoinCode(code, length)) {
        this.reject(socket, 400, 'Bad Request');
        return;
      }

      let roomCode: string;
      try {
        // Token may be the edit code or the view (display) code.
        roomCode = await this.sessions.resolveRoomCode(code);
      } catch {
        this.reject(socket, 404, 'Not Found');
        return;
      }

      // Load the room BEFORE finishing the WS handshake so the client's
      // immediate sync step-1 is not dropped (no handler yet).
      const room = await this.rooms.getOrLoad(roomCode);

      if (!this.wss) {
        this.reject(socket, 503, 'Service Unavailable');
        return;
      }

      if (socket.destroyed) {
        return;
      }

      socket.off('error', onSocketError);
      this.wss.handleUpgrade(request, socket, head, (ws: WebSocket) => {
        this.connections.attach(ws, room);
        this.logger.debug(
          `Client connected to ${roomCode} via ${code} (${room.conns.size} total)`,
        );
      });
    } catch (err) {
      this.logger.error(
        'WebSocket upgrade failed',
        err instanceof Error ? err.stack : String(err),
      );
      this.reject(socket, 500, 'Internal Server Error');
    }
  }

  private reject(
    socket: Duplex,
    status: number,
    reason: string,
    headers: Record<string, string> = {},
  ): void {
    const extra = Object.entries(headers)
      .map(([name, value]) => `${name}: ${value}\r\n`)
      .join('');
    try {
      socket.write(
        `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n${extra}\r\n`,
      );
    } catch {
      // ignore
    }
    socket.destroy();
  }
}
