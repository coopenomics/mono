import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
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

export type IntercoopAuthRequestInput = Pick<
  IntercoopAuthenticatedRequest,
  'method' | 'originalUrl' | 'url' | 'headers' | 'rawBody'
> & {
  body?: unknown;
};

const BODYLESS_HTTP_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'DELETE']);

interface ParsedAuthHeaders {
  chainId: string;
  account: string;
  timestamp: string;
  signature: string;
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
    const pathWithQuery = request.originalUrl || request.url || '/';
    const rawBody = this.resolveRawBody(request);
    const { canonical, bodyHashHex } = buildIntercoopRequestDigest({
      method: request.method || 'GET',
      pathWithQuery,
      rawBody,
      timestamp: parsed.timestamp,
    });

    const matchedKey = await this.verifyWithKeyRotation(
      parsed.chainId,
      parsed.account,
      canonical,
      parsed.signature,
      request.body,
    );
    if (!matchedKey) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Signature verification failed for ${parsed.chainId}:${parsed.account}`,
        { retryable: false },
      );
    }

    // Replay-кэш фиксируем после проверки подписи, чтобы невалидные запросы не засоряли ключи.
    const claimed = await this.replayStore.claim(parsed.chainId, parsed.account, parsed.timestamp, bodyHashHex);
    if (!claimed) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_REPLAY_DETECTED,
        'Duplicate signed request detected (replay protection)',
        { retryable: false },
      );
    }

    return {
      chain_id: parsed.chainId,
      account: parsed.account,
      edge_key: edgeKeyOf(parsed.chainId, parsed.account),
      public_key: matchedKey,
    };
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
    this.assertTimestampWithinWindow(timestamp, nowMs);
    return { chainId, account, timestamp, signature };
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

  private assertTimestampWithinWindow(timestamp: string, nowMs: number): void {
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
  }

  private async verifyWithKeyRotation(
    chainId: string,
    account: string,
    canonicalMessage: string,
    signature: string,
    body: unknown,
  ): Promise<string | null> {
    const cachedKeys = await this.keyCache.get(chainId, account);
    if (cachedKeys && cachedKeys.length > 0) {
      const matched = verifyIntercoopMessageSignature(canonicalMessage, signature, cachedKeys);
      if (matched) return matched;
    }

    // Кэш пуст либо ключ сменился (ротация): выполняем ровно один принудительный
    // запрос разрешения из read-only RPC чужой цепи и обновляем кэш (TTL 5 мин).
    const freshKeys = await this.fetchAndCachePermissionKeys(chainId, account, body);
    return verifyIntercoopMessageSignature(canonicalMessage, signature, freshKeys);
  }

  private async fetchAndCachePermissionKeys(
    chainId: string,
    account: string,
    body: unknown,
  ): Promise<string[]> {
    const rpcUrl = await this.resolvePeerRpcUrl(chainId, account, body);
    const chainAccount = await this.multiChainClient.getAccount(chainId, account, rpcUrl ?? undefined);
    if (!chainAccount) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Peer account ${account} not found on chain ${chainId}`,
        { retryable: false },
      );
    }

    const keys = extractIntercoopPermissionKeys(chainAccount, 'intercoop', 'active');
    if (keys.length > 0) {
      await this.keyCache.set(chainId, account, keys);
    }
    return keys;
  }

  private async resolvePeerRpcUrl(chainId: string, account: string, body: unknown): Promise<string | null> {
    const registered = this.multiChainClient.getRegisteredRpcUrl(chainId);
    if (registered) return registered;

    const existingLink = await this.linkRepository.findByPeer(chainId, account);
    if (existingLink) {
      // Для уже известного ребра доверяем только сохранённому RPC. Адрес из тела
      // запроса не принимаем: иначе можно подменить RPC и подсунуть свои ключи.
      return existingLink.peer_rpc_url ?? null;
    }

    // Для первичного `POST /intercoop/link/propose` от нового партнёра из другой подсети
    // его `public_rpc_url` передаётся в теле запроса; после `get_info` мы проверяем, что
    // RPC действительно принадлежит заявленному `chain_id`.
    const candidateRpc =
      body && typeof body === 'object' && typeof (body as Record<string, unknown>).public_rpc_url === 'string'
        ? String((body as Record<string, unknown>).public_rpc_url)
        : null;
    if (candidateRpc) {
      const info = await this.multiChainClient.getInfo(chainId, candidateRpc);
      if (info.chain_id !== chainId) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
          `Peer RPC chain_id mismatch: expected ${chainId}, got ${info.chain_id}`,
          { retryable: false },
        );
      }
      return candidateRpc;
    }
    return null;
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
