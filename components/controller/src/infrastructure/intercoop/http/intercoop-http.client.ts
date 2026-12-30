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

    let rawBody = '';
    if (options.body !== undefined) {
      if (!options.skipPiiCheck) {
        assertNoPersonalData(options.body, `outbound ${method} ${normalizedPath}`);
      }
      rawBody = JSON.stringify(options.body);
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (signed) {
      const wif = await this.resolveSigningWif();
      const signedHeaders = signIntercoopRequestHeaders({
        coop: config.coopname,
        chainId: config.blockchain.id,
        method,
        pathWithQuery: normalizedPath,
        rawBody,
        wif,
      });
      Object.assign(headers, signedHeaders);
    }

    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? config.intercoop.http_timeout_ms;
    // timing: timeout — ограничение длительности исходящего HTTP-запроса к партнёру федерации
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(fullUrl, {
        method,
        headers,
        body: options.body !== undefined ? rawBody : undefined,
        signal: controller.signal,
      });

      const text = await response.text();
      if (!response.ok) {
        this.throwParsedPeerError(response.status, text, fullUrl);
      }
      return (text.length > 0 ? JSON.parse(text) : {}) as T;
    } catch (error: unknown) {
      if (error instanceof IntercoopError) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`IntercoopHttpClient ${method} ${fullUrl} failed: ${reason}`);
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `Peer request failed (${method} ${normalizedPath}): ${reason}`,
        { retryable: true, params: { url: fullUrl } },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private throwParsedPeerError(status: number, bodyText: string, url: string): never {
    try {
      const parsed = JSON.parse(bodyText) as Partial<IntercoopErrorPayload>;
      if (parsed && typeof parsed.code === 'string' && parsed.code in IntercoopErrorCode) {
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
