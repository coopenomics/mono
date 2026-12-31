import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Pool, PoolClient } from 'pg';
import {
  assertNoPersonalData,
  canonicalJcs,
  IntercoopError,
  IntercoopErrorCode,
  type ChangelogEnvelope,
  type IntercoopChangeOp,
  type LinkStateAnnouncement,
} from '@coopenomics/intercoop';
import {
  changesResponseSchema,
  eosioNameSchema,
  snapshotResponseSchema,
} from '@coopenomics/intercoop/schemas';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { INTERCOOP_CHANGELOG_NOTIFY_CHANNEL } from '~/domain/intercoop/events/intercoop.events';
import {
  INTERCOOP_CHANGELOG_REPOSITORY,
  type IntercoopChangelogCompactionResult,
  type IntercoopChangelogItem,
  type IntercoopChangelogRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { PG_POOL } from '~/infrastructure/database/kysely/kysely.provider';
import {
  fastSha256Hex,
  signChangelogOrigin,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import { IntercoopChangelogWatermarkStore } from '~/infrastructure/intercoop/redis/intercoop-redis.stores';

export interface PublishLocalChangeInput {
  app: string;
  entity_type: string;
  entity_key: string;
  op: IntercoopChangeOp;
  dto_version: string;
  payload: Record<string, unknown>;
  proof?: Record<string, unknown> | null;
  max_hops?: number;
}

export interface ChangelogNotificationEvent {
  app: string;
  seq: bigint;
}

export type ChangelogNotificationListener = (event: ChangelogNotificationEvent) => void;

export interface ChangesPageResult {
  items: ChangelogEnvelope[];
  next_seq: string;
  has_more: boolean;
}

export interface SnapshotResult {
  seq: string;
  generated_at: string;
  items: ChangelogEnvelope[];
  link_state?: LinkStateAnnouncement;
}

const LISTEN_RECONNECT_BASE_MS = 1_000;
const LISTEN_RECONNECT_MAX_MS = 30_000;
const DEFAULT_CHANGES_LIMIT = 200;
const MAX_CHANGES_LIMIT = 500;

/**
 * Transactional Outbox журнала репликации `intercoop_changelog` (FR16, FR17, NFR1, NFR4, NFR10).
 *
 * Отвечает за:
 * - запись локальных и ретранслированных изменений строго внутри `inTransaction(db, ...)`;
 * - проверку `assertNoPersonalData(payload)` и подпись `origin_sig` ключом кооператива;
 * - публикацию `NOTIFY intercoop_changelog, '<app>:<seq>'` строго после коммита;
 * - приём уведомлений через `LISTEN intercoop_changelog` для SSE-подписчиков;
 * - компактизацию старше `INTERCOOP_CHANGELOG_RETENTION_DAYS` (30 дней) с контролем `410 Gone`;
 * - выдачу порций `/intercoop/changes` и снимков `/intercoop/snapshot`.
 */
@Injectable()
export class ChangelogOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly listeners = new Set<ChangelogNotificationListener>();
  private listenClient: PoolClient | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private shuttingDown = false;
  private compactedFloorSeq = 0n;

  constructor(
    @Inject(INTERCOOP_CHANGELOG_REPOSITORY)
    private readonly changelogRepo: IntercoopChangelogRepository,
    private readonly httpClient: IntercoopHttpClient,
    private readonly logger: WinstonLoggerService,
    @Optional()
    @Inject(IntercoopChangelogWatermarkStore)
    private readonly watermarkStore: IntercoopChangelogWatermarkStore | null = null,
    @Optional()
    @Inject(PG_POOL)
    private readonly pgPool: Pool | null = null,
  ) {
    this.logger.setContext(ChangelogOutboxService.name);
  }

  async onModuleInit(): Promise<void> {
    if (this.watermarkStore) {
      try {
        this.compactedFloorSeq = await this.watermarkStore.getCompactedFloorSeq();
      } catch (error: unknown) {
        this.logger.warn(
          `Failed to load changelog compaction watermark: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (config.intercoop.enabled && this.pgPool) {
      void this.ensurePgListener();
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.listeners.clear();
    await this.releaseListenClient();
  }

  /**
   * Публикует локальное изменение в `intercoop_changelog` (`hop_count = 0`) внутри
   * `inTransaction(db, ...)`, подписывает `origin_sig` и после фиксации отправляет
   * `NOTIFY intercoop_changelog, '<app>:<seq>'`.
   */
  async publishLocal(input: PublishLocalChangeInput): Promise<ChangelogEnvelope> {
    this.validateLocalInput(input);
    assertNoPersonalData(input.payload, `changelog.publishLocal(${input.app})`);
    if (input.proof) {
      assertNoPersonalData(input.proof, `changelog.publishLocal(${input.app}).proof`);
    }

    const payloadHash = fastSha256Hex(canonicalJcs(input.payload));
    const createdAt = new Date();
    const createdAtIso = createdAt.toISOString();
    const originChainId = config.blockchain.id.toLowerCase();
    const originCoop = config.coopname.toLowerCase();
    const maxHops = Math.max(1, Math.min(input.max_hops ?? config.intercoop.max_hops, 32));
    const wif = await this.httpClient.resolveSigningWif();

    const inserted = await this.changelogRepo.insertLocal(
      {
        origin_chain_id: originChainId,
        origin_coop: originCoop,
        hop_count: 0,
        max_hops: maxHops,
        app: input.app,
        entity_type: input.entity_type,
        entity_key: input.entity_key,
        op: input.op,
        dto_version: input.dto_version,
        payload: input.payload,
        payload_hash: payloadHash,
        proof: input.proof ?? null,
        created_at: createdAt,
      },
      (originSeq) =>
        signChangelogOrigin(
          {
            origin_chain_id: originChainId,
            origin_coop: originCoop,
            origin_seq: originSeq.toString(),
            max_hops: maxHops,
            app: input.app,
            entity_type: input.entity_type,
            entity_key: input.entity_key,
            op: input.op,
            dto_version: input.dto_version,
            payload_hash: payloadHash,
            proof: input.proof ?? null,
            created_at: createdAtIso,
          },
          wif,
        ),
    );

    const envelope = this.toEnvelope(inserted);
    await this.emitAfterCommitNotification(envelope.app, BigInt(envelope.seq));
    return envelope;
  }

  /**
   * Сохраняет ретранслированную запись (`hop_count + 1`, сохраняя оригинальную `origin_sig`)
   * без продвижения `intercoop_peer_cursors` — используется при восстановлении из `/intercoop/snapshot`,
   * чтобы курсор двигался единожды после успешной обработки всего снимка.
   */
  async appendRelayed(envelope: ChangelogEnvelope): Promise<ChangelogEnvelope | null> {
    const entry = this.prepareRelayedInsert(envelope);
    const inserted = await this.changelogRepo.insert(entry);
    if (!inserted) return null;

    const relayed = this.toEnvelope(inserted);
    if (relayed.hop_count < relayed.max_hops) {
      await this.emitAfterCommitNotification(relayed.app, BigInt(relayed.seq));
    }
    return relayed;
  }

  /**
   * Атомарно сохраняет ретранслированную запись (`hop_count + 1`, сохраняя оригинальную
   * `origin_sig`) и продвигает курсор `intercoop_peer_cursors` внутри `inTransaction(db, ...)`.
   * После коммита публикует `NOTIFY intercoop_changelog, '<app>:<seq>'`, если запись новая.
   */
  async appendRelayedWithCursor(
    envelope: ChangelogEnvelope,
    cursor: { edgeKey: string; app: string; lastSeq: bigint; syncedAt?: Date },
  ): Promise<ChangelogEnvelope | null> {
    const entry = this.prepareRelayedInsert(envelope);
    const inserted = await this.changelogRepo.insertRelayedWithCursor(entry, cursor);
    if (!inserted) return null;

    const relayed = this.toEnvelope(inserted);
    if (relayed.hop_count < relayed.max_hops) {
      await this.emitAfterCommitNotification(relayed.app, BigInt(relayed.seq));
    }
    return relayed;
  }

  private prepareRelayedInsert(envelope: ChangelogEnvelope) {
    assertNoPersonalData(envelope.payload, `changelog.relay(${envelope.app})`);
    if (envelope.proof) {
      assertNoPersonalData(envelope.proof, `changelog.relay(${envelope.app}).proof`);
    }

    const nextHop = envelope.hop_count + 1;
    const maxHops = Math.max(1, Math.min(envelope.max_hops, config.intercoop.max_hops));
    return {
      origin_chain_id: envelope.origin_chain_id.toLowerCase(),
      origin_coop: envelope.origin_coop.toLowerCase(),
      origin_seq: String(envelope.origin_seq),
      hop_count: nextHop,
      max_hops: maxHops,
      app: envelope.app,
      entity_type: envelope.entity_type,
      entity_key: envelope.entity_key,
      op: envelope.op,
      dto_version: envelope.dto_version,
      payload: envelope.payload,
      payload_hash: envelope.payload_hash.toLowerCase(),
      proof: envelope.proof,
      origin_sig: envelope.origin_sig,
      created_at: new Date(envelope.created_at),
    };
  }

  /** Проверяет, встречалась ли уже оригинальная запись `(origin_chain_id, origin_coop, origin_seq)`. */
  async hasOrigin(originChainId: string, originCoop: string, originSeq: bigint): Promise<boolean> {
    return this.changelogRepo.existsByOrigin(originChainId, originCoop, originSeq);
  }

  /**
   * Проверяет, не устарел ли курсор `sinceSeq` за горизонтом компактизации (`410 Gone`, NFR4).
   *
   * Курсор устарел, если:
   * - `compactedFloorSeq > 0` и `sinceSeq < compactedFloorSeq` (часть событий после курсора удалена);
   * - либо минимальный сохранённый `seq` таблицы строго больше `sinceSeq + 1` для ненулевого
   *   курсора (защита при сбросе Redis-водяного знака).
   */
  async assertCursorNotExpired(sinceSeq: bigint): Promise<void> {
    const floor = await this.readCompactedFloorSeq();
    if (floor > 0n && sinceSeq < floor) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED,
        `Changelog cursor ${sinceSeq.toString()} is older than compacted floor ${floor.toString()}; fetch /intercoop/snapshot`,
        {
          httpStatus: 410,
          retryable: false,
          params: {
            since: sinceSeq.toString(),
            compacted_floor_seq: floor.toString(),
          },
        },
      );
    }

    if (sinceSeq > 0n) {
      const minSeq = await this.changelogRepo.getMinSeq();
      if (minSeq !== null && sinceSeq < minSeq - 1n) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED,
          `Changelog cursor ${sinceSeq.toString()} precedes oldest available seq ${minSeq.toString()}; fetch /intercoop/snapshot`,
          {
            httpStatus: 410,
            retryable: false,
            params: {
              since: sinceSeq.toString(),
              min_seq: minSeq.toString(),
            },
          },
        );
      }
    }
  }

  /** Выдаёт очередную порцию изменений `GET /intercoop/changes` (`410 Gone` при устаревшем курсоре). */
  async getChanges(params: {
    sinceSeq: bigint;
    apps?: string[];
    limit?: number;
  }): Promise<ChangesPageResult> {
    await this.assertCursorNotExpired(params.sinceSeq);

    const limit = Math.max(1, Math.min(params.limit ?? DEFAULT_CHANGES_LIMIT, MAX_CHANGES_LIMIT));
    const rows = await this.changelogRepo.findSince(params.sinceSeq, params.apps, limit + 1, {
      onlyRelayable: true,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const items = page.map((row) => this.toEnvelope(row));
    const nextSeq = items.length > 0 ? items[items.length - 1].seq : params.sinceSeq.toString();

    return changesResponseSchema.parse({
      items,
      next_seq: nextSeq,
      has_more: hasMore,
    });
  }

  /** Формирует компактизированный снимок состояния `GET /intercoop/snapshot`. */
  async getSnapshot(params: {
    apps?: string[];
    linkState?: LinkStateAnnouncement;
  }): Promise<SnapshotResult> {
    const snapshot = await this.changelogRepo.findLatestSnapshot(params.apps);
    const items = snapshot.items.map((row) => this.toEnvelope(row));
    // Снимок должен нести курсор не ниже порога компактизации: иначе после
    // восстановления потребитель снова получит 410 Gone (например, когда все
    // прежние записи удалены компактизацией и max(seq) таблицы меньше floor).
    const floorSeq = await this.readCompactedFloorSeq();
    const snapshotSeq = snapshot.seq > floorSeq ? snapshot.seq : floorSeq;
    return snapshotResponseSchema.parse({
      seq: snapshotSeq.toString(),
      generated_at: new Date().toISOString(),
      items,
      ...(params.linkState ? { link_state: params.linkState } : {}),
    });
  }

  /**
   * Компактизирует записи `intercoop_changelog` старше горизонта
   * `INTERCOOP_CHANGELOG_RETENTION_DAYS` (по умолчанию 30 дней).
   */
  async compactOldEntries(now = new Date()): Promise<IntercoopChangelogCompactionResult> {
    const retentionMs = config.intercoop.changelog_retention_days * 86_400_000;
    const cutoff = new Date(now.getTime() - retentionMs);
    const result = await this.changelogRepo.compactOlderThan(cutoff);

    if (result.maxDeletedSeq !== null && result.maxDeletedSeq > this.compactedFloorSeq) {
      this.compactedFloorSeq = result.maxDeletedSeq;
      if (this.watermarkStore) {
        try {
          this.compactedFloorSeq = await this.watermarkStore.advanceCompactedFloorSeq(result.maxDeletedSeq);
        } catch (error: unknown) {
          this.logger.warn(
            `Failed to persist compaction floor seq ${result.maxDeletedSeq.toString()}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }

    if (result.deletedCount > 0) {
      this.logger.log(
        `Compacted ${result.deletedCount} intercoop_changelog entries older than ${cutoff.toISOString()} (floorSeq=${this.compactedFloorSeq.toString()})`,
      );
    }
    return result;
  }

  /** Плановая ежедневная компактизация журнала репликации (`NFR4`, `NFR15`). */
  @Cron('0 4 * * *')
  async runScheduledCompaction(): Promise<IntercoopChangelogCompactionResult> {
    if (!config.intercoop.enabled) {
      return { deletedCount: 0, maxDeletedSeq: null };
    }
    return this.compactOldEntries();
  }

  /** Подписывает SSE-поток на уведомления `intercoop_changelog`. Возвращает функцию отписки. */
  subscribeNotifications(listener: ChangelogNotificationListener): () => void {
    this.listeners.add(listener);
    if (this.pgPool && !this.listenClient && !this.shuttingDown) {
      void this.ensurePgListener();
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Преобразует запись БД в строгий конверт протокола `ChangelogEnvelope`. */
  toEnvelope(item: IntercoopChangelogItem): ChangelogEnvelope {
    return {
      seq: String(item.seq),
      origin_coop: item.origin_coop.toLowerCase(),
      origin_chain_id: item.origin_chain_id.toLowerCase(),
      origin_seq: String(item.origin_seq),
      hop_count: Number(item.hop_count),
      max_hops: Number(item.max_hops),
      app: item.app,
      entity_type: item.entity_type,
      entity_key: item.entity_key,
      op: item.op,
      dto_version: item.dto_version,
      payload: item.payload,
      payload_hash: item.payload_hash.toLowerCase(),
      proof: item.proof,
      origin_sig: item.origin_sig,
      created_at: item.created_at instanceof Date ? item.created_at.toISOString() : String(item.created_at),
    };
  }

  private async readCompactedFloorSeq(): Promise<bigint> {
    if (this.watermarkStore) {
      try {
        const stored = await this.watermarkStore.getCompactedFloorSeq();
        if (stored > this.compactedFloorSeq) {
          this.compactedFloorSeq = stored;
        }
      } catch (error: unknown) {
        this.logger.warn(
          `Failed to read compaction watermark from Redis: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return this.compactedFloorSeq;
  }

  private async emitAfterCommitNotification(app: string, seq: bigint): Promise<void> {
    const payload = `${app}:${seq.toString()}`;
    try {
      await this.changelogRepo.notify(INTERCOOP_CHANGELOG_NOTIFY_CHANNEL, payload);
    } catch (error: unknown) {
      this.logger.warn(
        `pg_notify(${INTERCOOP_CHANGELOG_NOTIFY_CHANNEL}, ${payload}) failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    // Прямое уведомление локальных SSE-слушателей ускоряет доставку в одном процессе и работает в тестах без PG LISTEN.
    this.dispatchNotification({ app, seq });
  }

  private dispatchNotification(event: ChangelogNotificationEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error: unknown) {
        this.logger.warn(
          `Changelog SSE listener error: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private parseNotifyPayload(raw: string | undefined): ChangelogNotificationEvent | null {
    if (!raw) return null;
    const sep = raw.lastIndexOf(':');
    if (sep <= 0) return null;
    const app = raw.slice(0, sep);
    const seqStr = raw.slice(sep + 1);
    if (!/^\d+$/.test(seqStr)) return null;
    return { app, seq: BigInt(seqStr) };
  }

  private async ensurePgListener(): Promise<void> {
    if (!this.pgPool || this.listenClient || this.shuttingDown) return;

    try {
      const client = await this.pgPool.connect();
      this.listenClient = client;
      this.reconnectAttempts = 0;

      client.on('notification', (msg) => {
        if (msg.channel !== INTERCOOP_CHANGELOG_NOTIFY_CHANNEL) return;
        const parsed = this.parseNotifyPayload(msg.payload);
        if (parsed) this.dispatchNotification(parsed);
      });

      const handleDisconnect = (reason: string) => {
        if (this.listenClient === client) {
          this.listenClient = null;
        }
        try {
          client.release(true);
        } catch {
          // Клиент уже закрыт драйвером
        }
        if (!this.shuttingDown) {
          this.logger.warn(`PG LISTEN ${INTERCOOP_CHANGELOG_NOTIFY_CHANNEL} disconnected (${reason}); scheduling reconnect`);
          this.scheduleReconnect();
        }
      };

      client.on('error', (err) => handleDisconnect(err.message));
      client.on('end', () => handleDisconnect('connection ended'));

      await client.query(`LISTEN ${INTERCOOP_CHANGELOG_NOTIFY_CHANNEL}`);
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to establish PG LISTEN ${INTERCOOP_CHANGELOG_NOTIFY_CHANNEL}: ${error instanceof Error ? error.message : String(error)}`,
      );
      await this.releaseListenClient();
      if (!this.shuttingDown) {
        this.scheduleReconnect();
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.shuttingDown) return;
    const delayMs = Math.min(LISTEN_RECONNECT_BASE_MS * 2 ** this.reconnectAttempts, LISTEN_RECONNECT_MAX_MS);
    this.reconnectAttempts += 1;
    // timing: backoff — экспоненциальное переподключение PG LISTEN при обрыве соединения с базой
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.ensurePgListener();
    }, delayMs);
  }

  private async releaseListenClient(): Promise<void> {
    const client = this.listenClient;
    this.listenClient = null;
    if (!client) return;
    try {
      await client.query(`UNLISTEN ${INTERCOOP_CHANGELOG_NOTIFY_CHANNEL}`);
    } catch {
      // Соединение могло быть разорвано до остановки
    }
    try {
      client.release();
    } catch {
      // Уже освобождён
    }
  }

  private validateLocalInput(input: PublishLocalChangeInput): void {
    if (!eosioNameSchema.safeParse(input.app).success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_APP_INVALID,
        `Invalid federation app name: "${input.app}"`,
        { retryable: false },
      );
    }
    if (!input.entity_type || input.entity_type.length > 128) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'entity_type must be 1..128 chars',
        { retryable: false },
      );
    }
    if (!input.entity_key || input.entity_key.length > 256) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'entity_key must be 1..256 chars',
        { retryable: false },
      );
    }
  }
}
