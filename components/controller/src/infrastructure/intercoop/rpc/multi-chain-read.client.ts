import { Injectable } from '@nestjs/common';
import { APIClient, FetchProvider } from '@wharfkit/antelope';
import { edgeIdOf, IntercoopError, IntercoopErrorCode, normalizeChainId } from '@coopenomics/intercoop';
import { IntercoopContract } from 'cooptypes';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';

export interface MultiChainInfoResult {
  chain_id: string;
  head_block_num: number;
  last_irreversible_block_num: number;
  head_block_time: string;
}

export interface MultiChainCodeHashResult {
  account_name: string;
  code_hash: string;
}

export interface MultiChainTableRowsParams {
  code: string;
  scope: string;
  table: string;
  lower_bound?: string | number;
  upper_bound?: string | number;
  index_position?: string;
  key_type?: string;
  limit?: number;
  reverse?: boolean;
}

export interface MultiChainTableRowsResult<T = Record<string, unknown>> {
  rows: T[];
  more: boolean;
  next_key?: string;
}

export interface MultiChainAccountResult {
  account_name: string;
  permissions: Array<{
    perm_name: string;
    parent: string;
    required_auth: {
      threshold: number;
      keys: Array<{ key: string; weight: number }>;
      accounts?: Array<{ permission: { actor: string; permission: string }; weight: number }>;
    };
  }>;
}

interface PooledClient {
  rpcUrl: string;
  client: APIClient;
}

const ZERO_CODE_HASH = '0'.repeat(64);

/**
 * Строго read-only межподсетевой клиент COOPOS (NFR19).
 *
 * Держит пул `APIClient` (`@wharfkit/antelope`) по `chain_id → rpc_url` и
 * предоставляет исключительно четыре разрешённые операции чтения:
 * `get_info`, `get_code_hash`, `get_table_rows`, `get_account`.
 * Отправка транзакций в чужую подсеть архитектурно исключена.
 */
@Injectable()
export class MultiChainReadClient {
  private readonly pool = new Map<string, PooledClient>();

  constructor(private readonly logger: WinstonLoggerService) {
    this.logger.setContext(MultiChainReadClient.name);
    // Свою подсеть регистрируем сразу, чтобы межподсетевой и внутрисетевой
    // пути работали единообразно через один read-only пул.
    this.registerRpcUrl(config.blockchain.id, config.blockchain.url);
  }

  /** Регистрирует или обновляет публичный read-only RPC-адрес для `chain_id`. */
  registerRpcUrl(chainId: string, rpcUrl: string): void {
    const normalizedChain = normalizeChainId(chainId);
    const normalizedUrl = rpcUrl.trim().replace(/\/+$/, '');
    const existing = this.pool.get(normalizedChain);
    if (existing && existing.rpcUrl === normalizedUrl) return;

    this.pool.set(normalizedChain, { rpcUrl: normalizedUrl, client: this.buildClient(normalizedUrl) });
  }

  private buildClient(rpcUrl: string): APIClient {
    return new APIClient({
      provider: new FetchProvider(rpcUrl, {
        fetch: (input, init) => this.fetchWithTimeout(input, init),
      }),
    });
  }

  /** Возвращает зарегистрированный read-only RPC URL для `chain_id` (или `null`). */
  getRegisteredRpcUrl(chainId: string): string | null {
    const normalizedChain = normalizeChainId(chainId);
    return this.pool.get(normalizedChain)?.rpcUrl ?? null;
  }

  private resolveClient(chainId: string, rpcUrlOverride?: string): { client: APIClient; rpcUrl: string } {
    const normalizedChain = normalizeChainId(chainId);
    if (rpcUrlOverride) {
      // Адрес из запроса партнёра используется только на один вызов и не попадает
      // в пул: иначе чужой узел мог бы подменить проверенный RPC для всей цепи.
      const normalizedUrl = rpcUrlOverride.trim().replace(/\/+$/, '');
      return { client: this.buildClient(normalizedUrl), rpcUrl: normalizedUrl };
    }
    const entry = this.pool.get(normalizedChain);
    if (!entry) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `No read-only RPC registered for chain ${normalizedChain}`,
        { retryable: true, params: { chain_id: normalizedChain } },
      );
    }
    return entry;
  }

  private async fetchWithTimeout(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    // timing: timeout — ограничение длительности одиночного read-only RPC-запроса к чужой подсети
    const timer = setTimeout(() => controller.abort(), config.intercoop.rpc_timeout_ms);
    try {
      return await fetch(input, {
        ...init,
        signal: init?.signal ?? controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Read-only `v1/chain/get_info`. */
  async getInfo(chainId: string, rpcUrlOverride?: string): Promise<MultiChainInfoResult> {
    const { client } = this.resolveClient(chainId, rpcUrlOverride);
    try {
      const info = await client.v1.chain.get_info();
      const json = info.toJSON() as Record<string, unknown>;
      return {
        chain_id: String(json.chain_id).toLowerCase(),
        head_block_num: Number(json.head_block_num),
        last_irreversible_block_num: Number(json.last_irreversible_block_num),
        head_block_time: String(json.head_block_time),
      };
    } catch (error: unknown) {
      throw this.peerUnreachable('get_info', chainId, error);
    }
  }

  /** Read-only `v1/chain/get_code_hash` — хэш WASM-байткода контракта для аттестации. */
  async getCodeHash(chainId: string, accountName: string, rpcUrlOverride?: string): Promise<string | null> {
    const { client } = this.resolveClient(chainId, rpcUrlOverride);
    try {
      const response = (await client.call({
        path: '/v1/chain/get_code_hash',
        params: { account_name: accountName },
      })) as MultiChainCodeHashResult;
      const hash = String(response?.code_hash ?? '').toLowerCase();
      if (!hash || hash === ZERO_CODE_HASH) return null;
      return hash;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (/account_query_exception|unknown key|does not exist|no such account/i.test(message)) {
        return null;
      }
      this.logger.warn(`MultiChainReadClient.getCodeHash(${accountName}) failed: ${message}`);
      throw this.peerUnreachable('get_code_hash', chainId, error);
    }
  }

  /** Read-only `v1/chain/get_table_rows`. */
  async getTableRows<T = Record<string, unknown>>(
    chainId: string,
    params: MultiChainTableRowsParams,
    rpcUrlOverride?: string,
  ): Promise<MultiChainTableRowsResult<T>> {
    const { client } = this.resolveClient(chainId, rpcUrlOverride);
    try {
      const response = (await client.call({
        path: '/v1/chain/get_table_rows',
        params: {
          json: true,
          code: params.code,
          scope: params.scope,
          table: params.table,
          lower_bound: params.lower_bound !== undefined ? String(params.lower_bound) : undefined,
          upper_bound: params.upper_bound !== undefined ? String(params.upper_bound) : undefined,
          index_position: params.index_position,
          key_type: params.key_type,
          limit: params.limit ?? 100,
          reverse: params.reverse ?? false,
        },
      })) as MultiChainTableRowsResult<T>;
      return {
        rows: Array.isArray(response?.rows) ? response.rows : [],
        more: Boolean(response?.more),
        next_key: response?.next_key,
      };
    } catch (error: unknown) {
      throw this.peerUnreachable('get_table_rows', chainId, error);
    }
  }

  private peerUnreachable(operation: string, chainId: string, error: unknown): IntercoopError {
    if (error instanceof IntercoopError) return error;
    const message = error instanceof Error ? error.message : String(error);
    return new IntercoopError(
      IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
      `Peer RPC ${operation} failed for chain ${chainId}: ${message}`,
      { retryable: true, params: { chain_id: chainId, operation } },
    );
  }

  /** Read-only `v1/chain/get_account`. */
  async getAccount(
    chainId: string,
    accountName: string,
    rpcUrlOverride?: string,
  ): Promise<MultiChainAccountResult | null> {
    const { client } = this.resolveClient(chainId, rpcUrlOverride);
    try {
      const response = await client.v1.chain.get_account(accountName);
      // Wharfkit Struct.toJSON() не разворачивает вложенные Name/PublicKey/UInt32 —
      // глубокая сериализация приводит permissions/keys/threshold к простым JSON-типам.
      return JSON.parse(JSON.stringify(response)) as MultiChainAccountResult;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (/account_query_exception|unknown key|Account Query Exception|does not exist/i.test(message)) {
        return null;
      }
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `Failed to fetch account ${accountName} from chain ${chainId}: ${message}`,
        { retryable: true, params: { chain_id: chainId, account: accountName } },
      );
    }
  }

  /**
   * O(1)-чтение строки `intercoop::links` без вторичных индексов (NFR14, Эпик 1 99D-3):
   * читает по первичному ключу `lower_bound = upper_bound = edgeIdOf(edgeKeyHex)`
   * и обязательно сверяет полное 256-битное равенство `row.edge_key === edgeKeyHex`.
   */
  async getLinkRow(
    chainId: string,
    coopname: string,
    edgeKeyHex: string,
    rpcUrlOverride?: string,
  ): Promise<IntercoopContract.Tables.Links.ILink | null> {
    const normalizedEdgeKey = edgeKeyHex.trim().toLowerCase();
    const edgeId = edgeIdOf(normalizedEdgeKey);
    const result = await this.getTableRows<IntercoopContract.Tables.Links.ILink>(
      chainId,
      {
        code: IntercoopContract.contractName.production,
        scope: coopname,
        table: IntercoopContract.Tables.Links.tableName,
        lower_bound: edgeId,
        upper_bound: edgeId,
        index_position: 'primary',
        key_type: 'i64',
        limit: 1,
      },
      rpcUrlOverride,
    );

    const row = result.rows[0];
    if (!row) return null;
    if (String(row.edge_key ?? '').toLowerCase() !== normalizedEdgeKey) {
      return null;
    }
    return row;
  }
}
