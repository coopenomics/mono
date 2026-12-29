import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import axios, { AxiosError, type AxiosRequestConfig } from 'axios';
import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import { SberEnvironment } from '../../domain/enums/sberpoll.enums';

export interface SberMtlsMaterial {
  pfx: Buffer;
  passphrase: string;
  sha256: string;
}

export interface SberRequestOptions {
  env: SberEnvironment;
  path: string;
  method: 'GET' | 'POST';
  mtls: SberMtlsMaterial;
  headers?: Record<string, string>;
  params?: Record<string, string | number | undefined>;
  data?: unknown;
  timeoutMs?: number;
}

/** Минимальный интервал между последовательными запросами к Sber API (требование банка >= 2 с). */
export const SBER_MIN_REQUEST_INTERVAL_MS = 2100;

/** Максимальное число повторов при HTTP 429 / 5xx. */
const MAX_RETRY_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 1000;
const DEFAULT_TIMEOUT_MS = 20_000;

export function getSberBaseUrl(env: SberEnvironment): string {
  return env === SberEnvironment.PRODUCTION
    ? 'https://fintech.sberbank.ru:9443'
    : 'https://iftfintech.testsbi.sberbank.ru:9443';
}

/** Очистить строку от потенциальных секретов перед записью в логи или ошибки. */
export function sanitizeSberSecretText(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(client_secret|access_token|refresh_token|passphrase|password|p12)=([^&\s]+)/gi, '$1=[REDACTED]')
    .replace(/("(?:client_secret|access_token|refresh_token|passphrase|password)"\s*:\s*)"[^"]*"/gi, '$1"[REDACTED]"');
}

function pauseMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    // timing: throttle — соблюдение лимита частоты запросов Sber API (>= 2.1 с) и экспоненциальный backoff при 429/5xx
    setTimeout(resolve, ms);
  });
}

@Injectable()
export class SberMtlsHttpClient implements OnModuleDestroy {
  private cachedAgent: { sha256: string; agent: https.Agent } | null = null;
  private caBundle: Buffer | null = null;
  private lastRequestAt = 0;
  private rateLimitChain: Promise<void> = Promise.resolve();

  constructor(@Inject(LOGGER_PORT) private readonly logger: ILoggerPort) {
    this.logger.setContext(SberMtlsHttpClient.name);
  }

  onModuleDestroy(): void {
    this.destroyCachedAgent();
  }

  /** Уничтожить кэшированный mTLS https.Agent (например, при загрузке нового .p12). */
  destroyCachedAgent(): void {
    if (this.cachedAgent) {
      this.cachedAgent.agent.destroy();
      this.cachedAgent = null;
    }
  }

  /** Прочитать бандл корневых УЦ Сбера и Минцифры с диска один раз. */
  getTrustedCaBundle(): Buffer {
    if (!this.caBundle) {
      const caPath = path.join(__dirname, '..', 'certs', 'sber-mintsifry-ca.pem');
      this.caBundle = fs.readFileSync(caPath);
    }
    return this.caBundle;
  }

  /** Собрать или вернуть кэшированный https.Agent строго в оперативной памяти. */
  getOrCreateAgent(mtls: SberMtlsMaterial): https.Agent {
    if (this.cachedAgent && this.cachedAgent.sha256 === mtls.sha256) {
      return this.cachedAgent.agent;
    }
    this.destroyCachedAgent();

    const agent = new https.Agent({
      pfx: mtls.pfx,
      passphrase: mtls.passphrase,
      ca: this.getTrustedCaBundle(),
      rejectUnauthorized: true,
      keepAlive: true,
      maxSockets: 2,
    });
    this.cachedAgent = { sha256: mtls.sha256, agent };
    return agent;
  }

  /** Базовый URL Sber API (вынесен в protected-метод для подмены в локальных mTLS-тестах). */
  protected resolveBaseUrl(env: SberEnvironment): string {
    return getSberBaseUrl(env);
  }

  /** Минимальная пауза между запросами к Sber API (вынесена в protected-метод для локальных тестов). */
  protected getMinRequestIntervalMs(): number {
    return SBER_MIN_REQUEST_INTERVAL_MS;
  }

  /**
   * Выполнить mTLS HTTP-запрос к Sber API с соблюдением паузы >= 2100 мс,
   * экспоненциальным backoff на 429/5xx и санитизацией ошибок.
   */
  async request<T>(options: SberRequestOptions): Promise<{ status: number; data: T }> {
    const config: AxiosRequestConfig = {
      url: `${this.resolveBaseUrl(options.env)}${options.path}`,
      method: options.method,
      httpsAgent: this.getOrCreateAgent(options.mtls),
      headers: options.headers,
      params: options.params,
      data: options.data,
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    };

    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt += 1) {
      await this.enforceRateLimit();
      try {
        const response = await axios.request<T>(config);
        return { status: response.status, data: response.data };
      } catch (err: unknown) {
        const delayMs = this.resolveRetryDelayOrThrow(err as AxiosError, options, attempt);
        // timing: backoff — экспоненциальная пауза при HTTP 429/5xx Sber API
        await pauseMs(delayMs);
      }
    }

    throw DomainError.internal('SBERPOLL_API_REQUEST_FAILED', {
      path: options.path,
      status: 'MAX_RETRIES',
      detail: 'MAX_RETRIES',
    });
  }

  /** Сбросить таймер паузы (используется в юнит-тестах). */
  resetRateLimitState(): void {
    this.lastRequestAt = 0;
  }

  private resolveRetryDelayOrThrow(
    axiosErr: AxiosError,
    options: SberRequestOptions,
    attempt: number
  ): number {
    const status = axiosErr.response?.status;
    if (status === 401) {
      throw new SberUnauthorizedError(this.extractSafeErrorDetail(axiosErr));
    }

    const isRetryable = status === 429 || (typeof status === 'number' && status >= 500);
    if (isRetryable && attempt < MAX_RETRY_ATTEMPTS) {
      const delayMs = BASE_BACKOFF_MS * 2 ** (attempt - 1);
      this.logger.warn(
        `Sber API вернул HTTP ${status} по пути ${options.path}, повтор ${attempt + 1}/${MAX_RETRY_ATTEMPTS} через ${delayMs} мс`
      );
      return delayMs;
    }

    const safeDetail = this.extractSafeErrorDetail(axiosErr);
    this.logger.error(`Ошибка запроса к Sber API (${options.method} ${options.path}): ${safeDetail}`);
    throw DomainError.internal('SBERPOLL_API_REQUEST_FAILED', {
      path: options.path,
      status: String(status ?? axiosErr.code ?? 'NETWORK'),
      detail: safeDetail,
    });
  }

  private async enforceRateLimit(): Promise<void> {
    const prev = this.rateLimitChain;
    let release!: () => void;
    this.rateLimitChain = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    try {
      const minIntervalMs = this.getMinRequestIntervalMs();
      const elapsed = Date.now() - this.lastRequestAt;
      if (minIntervalMs > 0 && this.lastRequestAt > 0 && elapsed < minIntervalMs) {
        // timing: throttle — минимальная пауза 2.1 с между запросами к Sber API
        await pauseMs(minIntervalMs - elapsed);
      }
      this.lastRequestAt = Date.now();
    } finally {
      release();
    }
  }

  private extractSafeErrorDetail(err: AxiosError): string {
    const status = err.response?.status;
    const rawBody = err.response?.data;
    let snippet = '';
    if (typeof rawBody === 'string') {
      snippet = rawBody.slice(0, 240);
    } else if (rawBody && typeof rawBody === 'object') {
      const rec = rawBody as Record<string, unknown>;
      const parts = [rec.error, rec.error_description, rec.message, rec.code]
        .filter((v): v is string => typeof v === 'string' && v.length > 0);
      snippet = parts.join(': ').slice(0, 240);
    }
    const base = snippet || err.message || err.code || 'unknown error';
    return sanitizeSberSecretText(status ? `HTTP ${status}: ${base}` : base);
  }
}

/** Специальная внутренняя ошибка HTTP 401 для автоматического обновления access_token. */
export class SberUnauthorizedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SberUnauthorizedError';
  }
}
