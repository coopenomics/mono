import { Inject, Injectable } from '@nestjs/common';
import {
  assertNoPersonalData,
  IntercoopError,
  IntercoopErrorCode,
  type IntercoopErrorPayload,
} from '@coopenomics/intercoop';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { VAULT_DOMAIN_SERVICE, type VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import { wifPermissions } from '~/domain/vault/types/vault.types';
import { signIntercoopRequestHeaders } from '../crypto/intercoop-signature.util';

export interface IntercoopHttpRequestOptions {
  baseUrl: string;
  path: string;
  method?: 'GET' | 'POST';
  body?: unknown;
  signed?: boolean;
  timeoutMs?: number;
  /** Отключает проверку ПДн только для строго системных эндпоинтов без пользовательского payload. */
  skipPiiCheck?: boolean;
}

/**
 * Исходящий HTTP-клиент межузлового протокола `intercoop` v1 (FR9, NFR9, NFR10).
 *
 * Автоматически:
 * - проверяет исходящий payload через `assertNoPersonalData` (0 анкетных ПДн);
 * - подписывает запросы ключом разрешения `intercoop` из Vault (с fallback на `active`)
 *   и выставляет заголовки `X-Coop`, `X-Chain`, `X-Timestamp`, `X-Signature`;
 * - преобразует структурированные ошибки партнёра (`IntercoopErrorPayload`) обратно в `IntercoopError`.
 */
@Injectable()
export class IntercoopHttpClient {
  constructor(
    @Inject(VAULT_DOMAIN_SERVICE) private readonly vault: VaultDomainService,
    private readonly logger: WinstonLoggerService,
  ) {
    this.logger.setContext(IntercoopHttpClient.name);
  }

  /** Получает WIF-ключ кооператива: приоритет `intercoop`, fallback `active`. */
  async resolveSigningWif(): Promise<string> {
    const intercoopWif = await this.vault.getWif(config.coopname, wifPermissions.Intercoop);
    if (intercoopWif) return intercoopWif;
    const activeWif = await this.vault.getWif(config.coopname, wifPermissions.Active);
    if (activeWif) return activeWif;
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      `Cooperative signing key is not configured in vault for ${config.coopname}`,
      { retryable: false },
    );
  }

  /** Выполняет HTTP-запрос к узлу партнёра и возвращает разобранный JSON-ответ. */
  async requestJson<T>(options: IntercoopHttpRequestOptions): Promise<T> {
    const method = options.method ?? 'GET';
    const signed = options.signed ?? true;
    const normalizedBase = options.baseUrl.replace(/\/+$/, '');
    const normalizedPath = options.path.startsWith('/') ? options.path : `/${options.path}`;
    const fullUrl = `${normalizedBase}${normalizedPath}`;
    const rawBody = this.serializeBody(options.body, method, normalizedPath, options.skipPiiCheck);
    const headers = await this.buildHeaders(method, normalizedPath, rawBody, options.body !== undefined, signed);

    return this.executeJsonFetch<T>({
      fullUrl,
      normalizedPath,
      method,
      headers,
      body: options.body !== undefined ? rawBody : undefined,
      timeoutMs: options.timeoutMs ?? config.intercoop.http_timeout_ms,
    });
  }

  /**
   * Открывает подписанный SSE-поток `GET /intercoop/changes/stream?...` без
   * буферизации тела в памяти (`NFR15`). Ошибки HTTP (включая `410 Gone`)
   * разбираются в типизированный `IntercoopError`.
   */
  async openEventStream(options: {
    baseUrl: string;
    path: string;
    signal?: AbortSignal;
    connectTimeoutMs?: number;
  }): Promise<globalThis.Response> {
    const normalizedBase = options.baseUrl.replace(/\/+$/, '');
    const normalizedPath = options.path.startsWith('/') ? options.path : `/${options.path}`;
    const fullUrl = `${normalizedBase}${normalizedPath}`;
    const signedHeaders = await this.buildHeaders('GET', normalizedPath, '', false, true);
    const headers: Record<string, string> = {
      ...signedHeaders,
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
    };

    const connectController = new AbortController();
    const onExternalAbort = () => connectController.abort(options.signal?.reason);
    if (options.signal?.aborted) {
      connectController.abort(options.signal.reason);
    } else if (options.signal) {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    // timing: timeout — ограничение ожидания ответа заголовков SSE-потока от партнёра
    const connectTimer = setTimeout(
      () => connectController.abort(new Error('SSE connection timeout')),
      options.connectTimeoutMs ?? config.intercoop.http_timeout_ms,
    );

    try {
      const response = await fetch(fullUrl, {
        method: 'GET',
        headers,
        signal: connectController.signal,
      });
      clearTimeout(connectTimer);
      if (!response.ok) {
        const text = await response.text();
        this.throwParsedPeerError(response.status, text, fullUrl);
      }
      return response;
    } catch (error: unknown) {
      clearTimeout(connectTimer);
      if (options.signal) {
        options.signal.removeEventListener('abort', onExternalAbort);
      }
      if (error instanceof IntercoopError) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `Peer SSE stream failed (GET ${normalizedPath}): ${reason}`,
        { retryable: true, params: { url: fullUrl } },
      );
    }
  }

  private serializeBody(
    body: unknown,
    method: string,
    path: string,
    skipPiiCheck?: boolean,
  ): string {
    if (body === undefined) return '';
    if (!skipPiiCheck) {
      assertNoPersonalData(body, `outbound ${method} ${path}`);
    }
    return JSON.stringify(body);
  }

  private async buildHeaders(
    method: string,
    path: string,
    rawBody: string,
    hasBody: boolean,
    signed: boolean,
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (hasBody) headers['Content-Type'] = 'application/json';
    if (!signed) return headers;

    const wif = await this.resolveSigningWif();
    const signedHeaders = signIntercoopRequestHeaders({
      coop: config.coopname,
      chainId: config.blockchain.id,
      method,
      pathWithQuery: path,
      rawBody,
      wif,
    });
    return { ...headers, ...signedHeaders };
  }

  private async executeJsonFetch<T>(params: {
    fullUrl: string;
    normalizedPath: string;
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
  }): Promise<T> {
    const controller = new AbortController();
    // timing: timeout — ограничение длительности исходящего HTTP-запроса к партнёру федерации
    const timer = setTimeout(() => controller.abort(), params.timeoutMs);

    try {
      const response = await fetch(params.fullUrl, {
        method: params.method,
        headers: params.headers,
        body: params.body,
        signal: controller.signal,
      });

      const text = await response.text();
      if (!response.ok) {
        this.throwParsedPeerError(response.status, text, params.fullUrl);
      }
      return (text.length > 0 ? JSON.parse(text) : {}) as T;
    } catch (error: unknown) {
      if (error instanceof IntercoopError) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`IntercoopHttpClient ${params.method} ${params.fullUrl} failed: ${reason}`);
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `Peer request failed (${params.method} ${params.normalizedPath}): ${reason}`,
        { retryable: true, params: { url: params.fullUrl } },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private throwParsedPeerError(status: number, bodyText: string, url: string): never {
    try {
      const parsed = JSON.parse(bodyText) as Partial<IntercoopErrorPayload>;
      const knownCodes = new Set<string>(Object.values(IntercoopErrorCode));
      if (parsed && typeof parsed.code === 'string' && knownCodes.has(parsed.code)) {
        throw new IntercoopError(
          parsed.code as IntercoopErrorCode,
          parsed.message ?? `Peer returned ${parsed.code}`,
          {
            httpStatus: status,
            retryable: parsed.retryable ?? status >= 500,
            params: parsed.params,
          },
        );
      }
    } catch (nested) {
      if (nested instanceof IntercoopError) throw nested;
    }

    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
      `Peer HTTP ${status} from ${url}`,
      { httpStatus: status >= 400 ? status : 503, retryable: status === 429 || status >= 500 },
    );
  }
}
