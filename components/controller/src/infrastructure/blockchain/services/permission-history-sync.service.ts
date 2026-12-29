import { Inject, Injectable, OnApplicationBootstrap, OnModuleInit, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { SovietContract } from 'cooptypes';
import type { NativeDeltaEvent } from '@coopenomics/parser2';
import { FORK_AWARE_MARKER, type IForkAwareSyncer } from '@coopenomics/extension-kit/sync';
import { config } from '~/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { ForkRegistryService } from '~/shared/sync/fork';
import { PermissionHistorySource } from '~/domain/document-verifier/enums/permission-history.enum';
import type { IPermissionHistoryRecord } from '~/domain/document-verifier/interfaces/permission-history.interface';
import {
  PERMISSION_HISTORY_REPOSITORY,
  type PermissionHistoryRepository,
} from '~/domain/document-verifier/repositories/permission-history.repository';
import { chainTimeToDate } from '~/domain/account/services/participant-status-sync.service';
import type { IDelta } from '~/types/common';
import { BlockchainService } from '../blockchain.service';
import { ChainChangesService } from '../chain-changes.service';
import { CoopAccountRegistryService, extractBoardMembers } from './coop-account-registry.service';

/** Форма строки нативной таблицы SHiP `permission` от `@coopenomics/parser2`. */
export interface NativePermissionDeltaPayload {
  owner?: string;
  name?: string;
  parent?: string;
  last_updated?: string;
  auth?: {
    threshold?: number;
    keys?: Array<{ key: string; weight: number }>;
    accounts?: unknown[];
    waits?: unknown[];
  };
}

const RPC_SEED_BATCH_SIZE = 8;

function extractNativeIdentity(
  payload: NativePermissionDeltaPayload | null | undefined
): { owner: string; permName: string } | null {
  const owner = typeof payload?.owner === 'string' ? payload.owner.trim() : '';
  const permName = typeof payload?.name === 'string' ? payload.name.trim() : '';
  return owner && permName ? { owner, permName } : null;
}

function buildNativePermissionRecord(
  event: NativeDeltaEvent,
  payload: NativePermissionDeltaPayload,
  owner: string,
  permName: string
): IPermissionHistoryRecord {
  const auth = payload.auth;
  const rawKeys = Array.isArray(auth?.keys) ? auth.keys : [];
  return {
    username: owner,
    permission_name: permName,
    parent: typeof payload.parent === 'string' ? payload.parent : '',
    threshold: Number(auth?.threshold ?? 1),
    keys: rawKeys.map((k) => ({ public_key: String(k.key), weight: Number(k.weight) })),
    accounts: Array.isArray(auth?.accounts) ? auth.accounts : [],
    waits: Array.isArray(auth?.waits) ? auth.waits : [],
    block_num: Number(event.block_num),
    block_time: chainTimeToDate(event.block_time) ?? new Date(),
    is_deleted: event.present === false,
    source: PermissionHistorySource.LIVE,
    event_id: event.event_id ?? null,
  };
}

/**
 * Синхронизация локальной таблицы истории ключей (`permission_history`) для аккаунтов кооператива.
 *
 * Источники записей:
 *  - `live`: события `native-delta` (`table === 'permission'`) из потока `parser2`;
 *  - `rpc_seed`: начальный снимок текущих ключей из `get_account` для аккаунтов без истории
 *    (стенды разработки и пайщики, чьи аккаунты были созданы в другом кооперативе сети).
 *
 * Участвует в последовательном откате `ForkRegistryService`: при форке удаляет записи
 * отменённых блоков (`block_num > forkBlockNum`), не затрагивая `rpc_seed` (`block_num = 0`).
 */
@Injectable()
export class PermissionHistorySyncService implements OnModuleInit, OnApplicationBootstrap, IForkAwareSyncer {
  readonly [FORK_AWARE_MARKER] = true;

  constructor(
    @Inject(PERMISSION_HISTORY_REPOSITORY) private readonly repository: PermissionHistoryRepository,
    private readonly coopAccounts: CoopAccountRegistryService,
    private readonly blockchainService: BlockchainService,
    private readonly forkRegistry: ForkRegistryService,
    private readonly logger: WinstonLoggerService,
    @Optional() @Inject(ChainChangesService) private readonly chainChanges: ChainChangesService | null = null
  ) {
    this.logger.setContext(PermissionHistorySyncService.name);
  }

  onModuleInit(): void {
    this.forkRegistry.register(this);
  }

  onApplicationBootstrap(): void {
    // Начальный снимок для аккаунтов без истории выполняется в фоне, не блокируя старт узла.
    void this.seedMissingAccounts();
  }

  /** Обработка `native-delta` таблицы `permission` из `BlockchainConsumerService`. */
  async handleNativePermissionDelta(event: NativeDeltaEvent): Promise<boolean> {
    if (event.table !== 'permission') return false;

    const payload = event.data as NativePermissionDeltaPayload | null | undefined;
    const identity = extractNativeIdentity(payload);
    if (!identity || !payload) return false;

    const isCoop = await this.coopAccounts.isCoopAccount(identity.owner);
    if (!isCoop) return false;

    const record = buildNativePermissionRecord(event, payload, identity.owner, identity.permName);
    const inserted = await this.repository.upsert(record);
    if (inserted) {
      await this.chainChanges?.publishLocal('permission_history', `${identity.owner}:${identity.permName}`, {
        username: identity.owner,
      });
    }
    return inserted;
  }

  /** Контракт `IForkAwareSyncer`: удаляет записи отменённых при форке блоков (`block_num > forkBlockNum`). */
  async handleFork(forkBlockNum: number): Promise<void> {
    const removed = await this.repository.deleteAfterBlock(forkBlockNum);
    if (removed > 0) {
      this.logger.log(`История ключей: удалено ${removed} записей из отменённых блоков > ${forkBlockNum}`);
      await this.chainChanges?.publishLocal('permission_history', `fork:${forkBlockNum}`);
    }
  }

  /** При появлении нового участника кооператива регистрируем его и догружаем начальный снимок, если истории нет. */
  @OnEvent(`delta::${SovietContract.contractName.production}::${SovietContract.Tables.Participants.tableName}`)
  async onParticipantDelta(delta: IDelta): Promise<void> {
    if (delta.scope !== config.coopname) return;
    const username = String(delta.primary_key || (delta.value as { username?: string } | null)?.username || '');
    if (!username) return;
    this.coopAccounts.registerAccount(username);
    if (delta.present !== false) {
      void this.ensureSeeded(username);
    }
  }

  /** При изменении состава совета регистрируем всех членов и обеспечиваем наличие их снимка. */
  @OnEvent(`delta::${SovietContract.contractName.production}::${SovietContract.Tables.Boards.tableName}`)
  async onBoardDelta(delta: IDelta): Promise<void> {
    if (delta.scope !== config.coopname) return;
    const members = extractBoardMembers(delta.value);
    for (const username of members) {
      this.coopAccounts.registerAccount(username);
      if (delta.present !== false) {
        void this.ensureSeeded(username);
      }
    }
  }

  /** Обеспечивает наличие хотя бы одной записи истории для указанного аккаунта через `rpc_seed`. */
  async ensureSeeded(username: string): Promise<boolean> {
    try {
      if (!username) return false;
      const hasHistory = await this.repository.hasAnyForUsername(username);
      if (hasHistory) return false;
      return await this.seedAccount(username);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Не удалось снять начальный снимок ключей для ${username}: ${message}`);
      return false;
    }
  }

  /** Фоновая догрузка начальных снимков `rpc_seed` для всех аккаунтов кооператива без истории. */
  async seedMissingAccounts(): Promise<number> {
    let seeded = 0;
    try {
      const allAccounts = await this.coopAccounts.getAllAccounts();
      const missing = await this.repository.findUsernamesWithoutHistory(allAccounts);
      if (missing.length === 0) return 0;

      for (let i = 0; i < missing.length; i += RPC_SEED_BATCH_SIZE) {
        const batch = missing.slice(i, i + RPC_SEED_BATCH_SIZE);
        const results = await Promise.allSettled(batch.map((username) => this.seedAccount(username)));
        for (let j = 0; j < results.length; j++) {
          const result = results[j]!;
          if (result.status === 'fulfilled') {
            if (result.value) seeded += 1;
          } else {
            const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
            this.logger.warn(`Не удалось снять начальный снимок ключей для ${batch[j]}: ${message}`);
          }
        }
      }

      if (seeded > 0) {
        this.logger.log(`История ключей: загружены начальные снимки (rpc_seed) для ${seeded} аккаунт(ов)`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Фоновая загрузка начальных снимков ключей не удалась: ${message}`);
    }
    return seeded;
  }

  private async seedAccount(username: string): Promise<boolean> {
    const account = await this.blockchainService.getAccount(username);
    if (!account || !Array.isArray(account.permissions) || account.permissions.length === 0) {
      return false;
    }

    const rawCreated = account.created != null ? String(account.created) : null;
    const createdAt = chainTimeToDate(rawCreated) ?? new Date();
    const records: IPermissionHistoryRecord[] = account.permissions.map((perm) => ({
      username,
      permission_name: String(perm.perm_name),
      parent: perm.parent != null ? String(perm.parent) : '',
      threshold: Number(perm.required_auth?.threshold ?? 1),
      keys: (perm.required_auth?.keys ?? []).map((k) => ({
        public_key: String(k.key),
        weight: Number(k.weight),
      })),
      accounts: (perm.required_auth?.accounts ?? []).map((a) => ({
        permission: {
          actor: String(a.permission?.actor ?? ''),
          permission: String(a.permission?.permission ?? ''),
        },
        weight: Number(a.weight ?? 1),
      })),
      waits: (perm.required_auth?.waits ?? []).map((w) => ({
        wait_sec: Number(w.wait_sec ?? 0),
        weight: Number(w.weight ?? 1),
      })),
      block_num: 0,
      block_time: createdAt,
      is_deleted: false,
      source: PermissionHistorySource.RPC_SEED,
      event_id: null,
    }));

    const inserted = await this.repository.upsertBatch(records);
    if (inserted > 0) {
      await this.chainChanges?.publishLocal('permission_history', username, { username });
      return true;
    }
    return false;
  }
}
