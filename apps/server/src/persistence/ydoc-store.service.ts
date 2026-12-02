import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as Y from 'yjs';
import type { AppConfig } from '../config/configuration';
import { CompactionService } from './compaction.service';
import { PrismaService } from './prisma.service';

@Injectable()
export class YdocStoreService {
  private readonly logger = new Logger(YdocStoreService.name);
  /**
   * Per-session queue for every write (updates and compaction), so an update
   * can never be inserted between a snapshot encode and its `deleteMany`.
   */
  private readonly writeChains = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly compaction: CompactionService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  async loadDoc(code: string): Promise<Y.Doc> {
    const doc = new Y.Doc();
    const snapshot = await this.prisma.ySnapshot.findUnique({
      where: { code },
    });
    if (snapshot) {
      Y.applyUpdate(doc, new Uint8Array(snapshot.data), 'ydoc-store-load');
    }

    const updates = await this.prisma.yUpdate.findMany({
      where: { code },
      orderBy: { id: 'asc' },
    });
    for (const update of updates) {
      Y.applyUpdate(doc, new Uint8Array(update.data), 'ydoc-store-load');
    }

    return doc;
  }

  async storeUpdate(code: string, update: Uint8Array): Promise<void> {
    await this.prisma.yUpdate.create({
      data: {
        code,
        data: Buffer.from(update),
      },
    });
    await this.prisma.session.update({
      where: { code },
      data: { lastActiveAt: new Date() },
    });

    const pending = await this.prisma.yUpdate.count({ where: { code } });
    const threshold = this.config.get('compactEveryNUpdates', { infer: true });
    if (pending >= threshold) {
      await this.compaction.compact(code);
    }
  }

  /** Queued behind (and ahead of) any persist writes for the same session. */
  saveSnapshot(code: string, doc: Y.Doc): Promise<void> {
    return this.enqueue(code, async () => {
      const state = Y.encodeStateAsUpdate(doc);
      const maxDocBytes = this.config.get('maxDocBytes', { infer: true });
      if (state.byteLength > maxDocBytes) {
        this.logger.warn(
          `Session ${code} snapshot is ${state.byteLength}B (limit ${maxDocBytes}B)`,
        );
      }
      await this.compaction.saveState(code, state);
    }).catch((err: unknown) => this.ignoreIfSessionGone(code, err));
  }

  async flush(code: string): Promise<void> {
    const chain = this.writeChains.get(code) ?? Promise.resolve();
    await chain.catch(() => undefined);
  }

  bindPersistence(code: string, doc: Y.Doc): () => void {
    const handler = (update: Uint8Array, origin: unknown) => {
      if (origin === 'ydoc-store-load') {
        return;
      }
      this.enqueue(code, () => this.storeUpdate(code, update))
        .catch((err: unknown) => this.ignoreIfSessionGone(code, err))
        .catch((err: unknown) => {
          this.logger.error(
            `Failed to persist update for ${code}`,
            err instanceof Error ? err.stack : String(err),
          );
        });
    };
    doc.on('update', handler);
    return () => {
      doc.off('update', handler);
    };
  }

  /**
   * Queued writes can land after `DELETE /api/sessions/:code`; the only
   * foreign keys point at Session, so P2003/P2025 mean there is nothing to keep.
   */
  private ignoreIfSessionGone(code: string, err: unknown): void {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      (err.code === 'P2003' || err.code === 'P2025')
    ) {
      this.logger.debug(`Dropped write for deleted session ${code}`);
      return;
    }
    throw err;
  }

  /** Runs `task` after every earlier write for `code`; failures stay isolated. */
  private enqueue<T>(code: string, task: () => Promise<T>): Promise<T> {
    const previous = this.writeChains.get(code) ?? Promise.resolve();
    const result = previous.then(task);
    const next = result.then(
      () => undefined,
      () => undefined,
    );
    this.writeChains.set(code, next);
    void next.then(() => {
      if (this.writeChains.get(code) === next) {
        this.writeChains.delete(code);
      }
    });
    return result;
  }
}
