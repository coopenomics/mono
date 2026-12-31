import { CanActivate, ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import type { Request } from 'express';
import {
  edgeKeyOf,
  IntercoopError,
  IntercoopErrorCode,
  normalizeChainId,
  normalizeCoopAccount,
} from '@coopenomics/intercoop';
import config from '~/config/config';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  buildIntercoopRequestDigest,
  extractIntercoopPermissionKeys,
  INTERCOOP_HEADER_CHAIN,
  INTERCOOP_HEADER_COOP,
  INTERCOOP_HEADER_SIGNATURE,
  INTERCOOP_HEADER_TIMESTAMP,
  verifyIntercoopMessageSignature,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import {
  IntercoopReplayStore,
  PermissionKeyCache,
} from '~/infrastructure/intercoop/redis/intercoop-redis.stores';
import { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';
import {
  IntercoopMetricsService,
  IntercoopVerifyFailureKind,
} from '../services/intercoop-metrics.service';

/** Аутентифицированный узел-партнёр, прикрепляемый гвардом к HTTP-запросу. */
export interface AuthenticatedIntercoopPeer {
  chain_id: string;
  account: string;
  edge_key: string;
  public_key: string;
}

export type IntercoopAuthenticatedRequest = Request & {
  rawBody?: Buffer;
  intercoopPeer?: AuthenticatedIntercoopPeer;
};

/** Извлекает аутентифицированного партнёра из запроса после `IntercoopAuthGuard`. */
export function requireAuthenticatedIntercoopPeer(
  req: IntercoopAuthenticatedRequest,
): AuthenticatedIntercoopPeer {
  if (!req.intercoopPeer) {
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      'Missing authenticated intercoop peer context',
      { retryable: false },
    );
  }
  return req.intercoopPeer;
}

export type IntercoopAuthRequestInput = Pick<
  IntercoopAuthenticatedRequest,
  'method' | 'originalUrl' | 'url' | 'headers' | 'rawBody'
> & {
  body?: unknown;
};

const BODYLESS_HTTP_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'DELETE']);
const PROPOSE_PATH = '/intercoop/link/propose';
const ALLOWED_RPC_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:']);

interface ParsedAuthHeaders {
  chainId: string;
  account: string;
  timestamp: string;
  timestampMs: number;
  signature: string;
}

function isHttpRpcUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return ALLOWED_RPC_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

function isProposeRequest(method: string, pathWithQuery: string): boolean {
  // enum-literal: стандартный HTTP-метод протокола intercoop v1
  if (method.toUpperCase() !== 'POST') return false;
  const pathname = pathWithQuery.split('?')[0].replace(/\/+$/, '');
  return pathname === PROPOSE_PATH;
}

/**
 * Криптографическая аутентификация межузловых запросов `(chain_id, account)`
 * без общих секретов (FR9, NFR3, NFR9).
 *
 * Алгоритм:
 * 1. Разбор заголовков `X-Coop`, `X-Chain`, `X-Timestamp`, `X-Signature`.
 * 2. Проверка временного окна `±300 с` (`INTERCOOP_AUTH_WINDOW_SEC`).
 * 3. Вычисление дайджеста `sha256(METHOD\nPATH_WITH_QUERY\nsha256(rawBody)\nX-Timestamp)`.
 * 4. Сверка подписи против кэша публичных ключей разрешения (`intercoop` с fallback на
 *    `active`, TTL 5 мин); при промахе — ровно одно принудительное обновление из
 *    read-only RPC чужой цепи (прозрачная ротация ключей без простоя).
 * 5. Атомарная replay-защита в Redis (`SET ... EX 360 NX`).
 */
@Injectable()
export class IntercoopAuthGuard implements CanActivate {
  constructor(
    private readonly multiChainClient: MultiChainReadClient,
    private readonly keyCache: PermissionKeyCache,
    private readonly replayStore: IntercoopReplayStore,
    @Inject(INTERCOOP_LINK_REPOSITORY) private readonly linkRepository: IntercoopLinkRepository,
    @Optional()
    @Inject(IntercoopMetricsService)
    private readonly metrics: IntercoopMetricsService | null = null,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<IntercoopAuthenticatedRequest>();
    const peer = await this.authenticateRequest(request);
    request.intercoopPeer = peer;
    return true;
  }

  /**
   * Полная проверка подписи, временного окна, ключей разрешения и replay-кэша.
   * Вынесена в публичный метод для прямого модульного тестирования и микробенчмарка NFR3.
   */
  async authenticateRequest(
    request: IntercoopAuthRequestInput,
    nowMs = Date.now(),
  ): Promise<AuthenticatedIntercoopPeer> {
    const parsed = this.parseAndValidateHeaders(request.headers, nowMs);
    const method = (request.method || 'GET').toUpperCase();
    const pathWithQuery = request.originalUrl || request.url || '/';
    const rawBody = this.resolveRawBody(request);
    const { canonical, digestHex } = buildIntercoopRequestDigest({
      method,
      pathWithQuery,
      rawBody,
      timestamp: parsed.timestamp,
    });

    const matchedKey = await this.verifyWithKeyRotation({
      chainId: parsed.chainId,
      account: parsed.account,
      canonicalMessage: canonical,
      signature: parsed.signature,
      method,
      pathWithQuery,
      body: request.body,
    });
    if (!matchedKey) {
      this.metrics?.recordVerifyFailure(
        `${parsed.account}@${parsed.chainId.slice(0, 8)}`,
        IntercoopVerifyFailureKind.AUTH_SIGNATURE,
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      );
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Signature verification failed for ${parsed.chainId}:${parsed.account}`,
        { retryable: false },
      );
    }

    // Replay-кэш фиксируем после проверки подписи по полному digestHex (метод + путь + тело + ts):
    // разные GET-маршруты в одну миллисекунду не конфликтуют, а TTL покрывает и опережение часов.
    await this.claimReplaySlot(parsed, digestHex, nowMs);

    return {
      chain_id: parsed.chainId,
      account: parsed.account,
      edge_key: edgeKeyOf(parsed.chainId, parsed.account),
      public_key: matchedKey,
    };
  }

  private async claimReplaySlot(
    parsed: ParsedAuthHeaders,
    digestHex: string,
    nowMs: number,
  ): Promise<void> {
    const futureSkewSec = Math.max(0, Math.ceil((parsed.timestampMs - nowMs) / 1000));
    const replayTtlSec = Math.max(
      config.intercoop.replay_ttl_sec,
      futureSkewSec + config.intercoop.auth_window_sec + 60,
    );
    const claimed = await this.replayStore.claim(
      parsed.chainId,
      parsed.account,
      parsed.timestamp,
      digestHex,
      replayTtlSec,
    );
    if (!claimed) {
      this.metrics?.recordVerifyFailure(
        `${parsed.account}@${parsed.chainId.slice(0, 8)}`,
        IntercoopVerifyFailureKind.REPLAY,
        IntercoopErrorCode.INTERCOOP_REPLAY_DETECTED,
      );
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_REPLAY_DETECTED,
        'Duplicate signed request detected (replay protection)',
        { retryable: false },
      );
    }
  }

  private parseAndValidateHeaders(headers: Request['headers'], nowMs: number): ParsedAuthHeaders {
    const rawCoop = this.readHeader(headers, INTERCOOP_HEADER_COOP);
    const rawChain = this.readHeader(headers, INTERCOOP_HEADER_CHAIN);
    const timestamp = this.readHeader(headers, INTERCOOP_HEADER_TIMESTAMP);
    const signature = this.readHeader(headers, INTERCOOP_HEADER_SIGNATURE);

    if (!rawCoop || !rawChain || !timestamp || !signature) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Missing required authentication headers (X-Coop, X-Chain, X-Timestamp, X-Signature)',
        { retryable: false },
      );
    }

    const { chainId, account } = this.normalizePeerIdentity(rawChain, rawCoop);
    const timestampMs = this.assertTimestampWithinWindow(timestamp, nowMs);
    return { chainId, account, timestamp, timestampMs, signature };
  }

  private normalizePeerIdentity(rawChain: string, rawCoop: string): { chainId: string; account: string } {
    try {
      return {
        chainId: normalizeChainId(rawChain),
        account: normalizeCoopAccount(rawCoop),
      };
    } catch (error: unknown) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        error instanceof Error ? error.message : 'Invalid X-Chain or X-Coop header',
        { retryable: false },
      );
    }
  }

  private assertTimestampWithinWindow(timestamp: string, nowMs: number): number {
    const parsedTimestampMs = Date.parse(timestamp);
    if (!Number.isFinite(parsedTimestampMs)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_SIGNATURE_EXPIRED,
        'Invalid ISO-8601 X-Timestamp header',
        { retryable: false },
      );
    }
    const maxSkewMs = config.intercoop.auth_window_sec * 1000;
    if (Math.abs(nowMs - parsedTimestampMs) > maxSkewMs) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_SIGNATURE_EXPIRED,
        `Request timestamp outside allowed ±${config.intercoop.auth_window_sec}s window`,
        { retryable: false, params: { timestamp } },
      );
    }
    return parsedTimestampMs;
  }

  private async verifyWithKeyRotation(params: {
    chainId: string;
    account: string;
    canonicalMessage: string;
    signature: string;
    method: string;
    pathWithQuery: string;
    body: unknown;
  }): Promise<string | null> {
    const cachedKeys = await this.keyCache.get(params.chainId, params.account);
    if (cachedKeys && cachedKeys.length > 0) {
      const matched = verifyIntercoopMessageSignature(params.canonicalMessage, params.signature, cachedKeys);
      if (matched) return matched;
    }

    // Кэш пуст либо ключ сменился (ротация): выполняем ровно один принудительный
    // запрос разрешения из read-only RPC чужой цепи и обновляем кэш (TTL 5 мин).
    const freshKeys = await this.fetchAndCachePermissionKeys(params);
    return verifyIntercoopMessageSignature(params.canonicalMessage, params.signature, freshKeys);
  }

  private async fetchAndCachePermissionKeys(params: {
    chainId: string;
    account: string;
    method: string;
    pathWithQuery: string;
    body: unknown;
  }): Promise<string[]> {
    const rpcUrl = await this.resolvePeerRpcUrl(params);
    const chainAccount = await this.multiChainClient.getAccount(
      params.chainId,
      params.account,
      rpcUrl ?? undefined,
    );
    if (!chainAccount) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Peer account ${params.account} not found on chain ${params.chainId}`,
        { retryable: false },
      );
    }

    const keys = extractIntercoopPermissionKeys(chainAccount, 'intercoop', 'active');
    if (keys.length > 0) {
      await this.keyCache.set(params.chainId, params.account, keys);
    }
    return keys;
  }

  private async resolvePeerRpcUrl(params: {
    chainId: string;
    account: string;
    method: string;
    pathWithQuery: string;
    body: unknown;
  }): Promise<string | null> {
    const registered = this.multiChainClient.getRegisteredRpcUrl(params.chainId);
    if (registered) return registered;

    const existingLink = await this.linkRepository.findByPeer(params.chainId, params.account);
    if (existingLink) {
      // Для уже известного ребра доверяем только сохранённому RPC. Адрес из тела
      // запроса не принимаем: иначе можно подменить RPC и подсунуть свои ключи.
      return existingLink.peer_rpc_url ?? null;
    }

    return this.resolveBootstrapProposeRpc(params);
  }

  private async resolveBootstrapProposeRpc(params: {
    chainId: string;
    method: string;
    pathWithQuery: string;
    body: unknown;
  }): Promise<string | null> {
    // RPC из тела запроса допустим исключительно для первичного `POST /intercoop/link/propose`
    // от нового партнёра из чужой подсети; на остальных маршрутах тело не может задавать RPC.
    if (!isProposeRequest(params.method, params.pathWithQuery)) return null;

    const rawRpc =
      params.body && typeof params.body === 'object'
        ? (params.body as Record<string, unknown>).public_rpc_url
        : null;
    if (typeof rawRpc !== 'string' || !isHttpRpcUrl(rawRpc)) return null;

    const info = await this.multiChainClient.getInfo(params.chainId, rawRpc);
    if (info.chain_id !== params.chainId) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Peer RPC chain_id mismatch: expected ${params.chainId}, got ${info.chain_id}`,
        { retryable: false },
      );
    }
    return rawRpc;
  }

  private readHeader(headers: Request['headers'], name: string): string | null {
    const raw = headers[name] ?? headers[name.toLowerCase()];
    if (typeof raw === 'string') return raw.trim() || null;
    if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0].trim() || null;
    return null;
  }

  private resolveRawBody(
    request: Pick<IntercoopAuthRequestInput, 'rawBody' | 'body' | 'method'>,
  ): Buffer | string {
    if (request.rawBody !== undefined) return request.rawBody;
    const method = (request.method || 'GET').toUpperCase();
    if (BODYLESS_HTTP_METHODS.has(method)) {
      return '';
    }
    if (request.body === undefined || request.body === null) return '';
    if (Buffer.isBuffer(request.body)) return request.body;
    if (typeof request.body === 'string') return request.body;
    if (typeof request.body === 'object' && Object.keys(request.body as object).length === 0) return '';
    return JSON.stringify(request.body);
  }
}
