import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import { Inject, Injectable } from '@nestjs/common';
import { DomainError, platformSettings } from '@coopenomics/extension-kit';
import {
  LOGGER_PORT,
  SECRET_CIPHER_PORT,
  type ILoggerPort,
  type ISecretCipherPort,
} from '@coopenomics/innercoop';
import type { SberpollCredentialsRecord } from '../../domain/entities/sberpoll.records';
import {
  SBER_FORBIDDEN_WRITE_SCOPES,
  SBER_READONLY_SCOPE,
  SberEnvironment,
  SberpollCertificateAlertLevel,
} from '../../domain/enums/sberpoll.enums';
import { SberpollRepository } from '../database/sberpoll.repository';
import {
  SberMtlsHttpClient,
  type SberMtlsMaterial,
  sanitizeSberSecretText,
} from './sber-mtls-http.client';

/** Обновлять access_token за 5 минут до истечения (срок жизни в Сбере — 60 минут). */
const ACCESS_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
/** Ротировать client_secret через 30 дней (жёсткий лимит Сбера — 40 дней). */
export const CLIENT_SECRET_ROTATION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Стандартный срок жизни access_token (60 мин) и refresh_token (180 дней), если не указан в ответе. */
const DEFAULT_ACCESS_TOKEN_TTL_SEC = 3600;
const DEFAULT_REFRESH_TOKEN_TTL_DAYS = 180;
/** Срок действия параметра state при прохождении OAuth2-входа через СберБизнес ID (15 минут). */
const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;
/** Максимальный размер контейнера .p12 (256 КБ — достаточно для любого клиентского ключа и цепочки). */
const MAX_P12_BYTES = 256 * 1024;

interface SberOAuthStatePayload {
  c: string;
  r: string;
  t: number;
  n: string;
}

export interface SberOAuthAuthorizeUrlResult {
  authorizeUrl: string;
  redirectUri: string;
}

export interface ParsedP12Certificate {
  expiresAt: Date;
  subjectCn: string;
  sha256: string;
}

export interface ConfigureSberCredentialsInput {
  env?: SberEnvironment;
  accountNumber: string;
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  refreshToken?: string;
  tokenScope?: string;
  pollIntervalMinutes?: number;
}

export interface ActiveSberSession {
  env: SberEnvironment;
  accountNumber: string;
  accessToken: string;
  mtls: SberMtlsMaterial;
}

interface SberOAuthTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
}

interface SberChangeSecretResponse {
  client_secret?: string;
  clientSecret?: string;
}

/** Проверить, содержит ли строка scope запрещённые права на списание средств. */
export function hasForbiddenWriteScopes(scope?: string | null): boolean {
  if (!scope) return false;
  const tokens = scope
    .split(/[\s,]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  return tokens.some((token) => SBER_FORBIDDEN_WRITE_SCOPES.includes(token));
}

/** Вычислить уровень предупреждения по сроку действия сертификата .p12. */
export function getCertificateAlertLevel(expiresAt: Date | null, now = new Date()): SberpollCertificateAlertLevel {
  if (!expiresAt) return SberpollCertificateAlertLevel.MISSING;
  const remainingMs = expiresAt.getTime() - now.getTime();
  if (remainingMs <= 0) return SberpollCertificateAlertLevel.EXPIRED;
  if (remainingMs <= 7 * DAY_MS) return SberpollCertificateAlertLevel.EXPIRING_7D;
  if (remainingMs <= 30 * DAY_MS) return SberpollCertificateAlertLevel.EXPIRING_30D;
  return SberpollCertificateAlertLevel.NONE;
}

/**
 * Проверить контейнер `.p12` и пароль строго в оперативной памяти (без записи на диск)
 * и извлечь дату истечения `notAfter`, `subject.CN` и SHA-256 хэш.
 */
export function parseP12InMemory(pfx: Buffer, passphrase: string): ParsedP12Certificate {
  if (!pfx || pfx.length === 0 || pfx.length > MAX_P12_BYTES) {
    throw DomainError.badRequest('SBERPOLL_P12_INVALID');
  }

  // 1. Извлекаем клиентский X.509-сертификат в PEM строго через stdin/stdout (с поддержкой -legacy).
  const pemOutput = extractClientCertPemInMemory(pfx, passphrase);
  const certMatch = pemOutput.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
  if (!certMatch) {
    throw DomainError.badRequest('SBERPOLL_P12_INVALID');
  }

  // 2. Проверяем совместимость .p12 и пароля непосредственно в OpenSSL внутри Node.js TLS.
  try {
    tls.createSecureContext({ pfx, passphrase });
  } catch {
    throw DomainError.badRequest('SBERPOLL_P12_INVALID');
  }

  const x509 = new X509Certificate(certMatch[0]);
  const expiresAt = new Date(x509.validTo);
  if (Number.isNaN(expiresAt.getTime())) {
    throw DomainError.badRequest('SBERPOLL_P12_INVALID');
  }

  const cnMatch = x509.subject.match(/CN=([^\n,]+)/);
  const subjectCn = cnMatch?.[1]?.trim() || x509.subject.replace(/\n/g, ', ').slice(0, 128);
  const sha256 = createHash('sha256').update(pfx).digest('hex');

  return { expiresAt, subjectCn, sha256 };
}

function extractClientCertPemInMemory(pfx: Buffer, passphrase: string): string {
  const attempts: string[][] = [
    ['pkcs12', '-clcerts', '-nokeys', '-passin', 'env:SBERPOLL_P12_PASS'],
    ['pkcs12', '-legacy', '-clcerts', '-nokeys', '-passin', 'env:SBERPOLL_P12_PASS'],
  ];
  const minimalEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    SBERPOLL_P12_PASS: passphrase,
  };

  for (const args of attempts) {
    try {
      const stdout = execFileSync('openssl', args, {
        input: pfx,
        env: minimalEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 5000,
      });
      const text = stdout.toString('utf-8');
      if (text.includes('BEGIN CERTIFICATE')) return text;
    } catch {
      // Пробуем следующий вариант флагов OpenSSL (например, -legacy для старых PBE-схем).
    }
  }

  throw DomainError.badRequest('SBERPOLL_P12_INVALID');
}

/** Сформировать read-only OAuth2 URL авторизации СберБизнес ID (строго без write-прав). */
export function buildSberReadOnlyOAuthUrl(params: {
  env: SberEnvironment;
  clientId: string;
  redirectUri: string;
  oauthState: string;
  nonce?: string;
}): string {
  const endpoint =
    params.env === SberEnvironment.PRODUCTION
      ? 'https://sbi.sberbank.ru:9443/ic/sso/api/v2/oauth/authorize'
      : 'https://edupir.testsbi.sberbank.ru:9443/ic/sso/api/v1/oauth/authorize';
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: params.clientId,
    scope: SBER_READONLY_SCOPE,
    redirect_uri: params.redirectUri,
    state: params.oauthState,
    nonce: params.nonce || randomBytes(12).toString('hex'),
    prompt: 'login',
  });
  return `${endpoint}?${query.toString()}`;
}

function validateRedirectUri(redirectUri: string, env?: SberEnvironment): string {
  const normalized = redirectUri.trim();
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw DomainError.badRequest('SBERPOLL_INVALID_REDIRECT_URI');
  }
  const allowHttp = env !== SberEnvironment.PRODUCTION;
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    throw DomainError.badRequest('SBERPOLL_INVALID_REDIRECT_URI');
  }
  return normalized;
}

@Injectable()
export class SberAuthService {
  private readonly consumedOAuthNonces = new Map<string, number>();

  constructor(
    private readonly repository: SberpollRepository,
    private readonly httpClient: SberMtlsHttpClient,
    @Inject(SECRET_CIPHER_PORT) private readonly cipher: ISecretCipherPort,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort
  ) {
    this.logger.setContext(SberAuthService.name);
  }

  private get coopname(): string {
    return platformSettings().coopname;
  }

  /** Сохранить или обновить учётные данные подключения (все секреты шифруются до записи в БД). */
  async configureCredentials(input: ConfigureSberCredentialsInput): Promise<SberpollCredentialsRecord> {
    const accountNumber = input.accountNumber.trim();
    if (!/^\d{20}$/.test(accountNumber)) {
      throw DomainError.badRequest('SBERPOLL_INVALID_ACCOUNT_NUMBER');
    }

    const pollIntervalMinutes = Math.max(1, Math.min(59, Math.round(input.pollIntervalMinutes ?? 5)));
    return this.repository.withAuthLock(this.coopname, async (store) => {
      const existing = await store.findOne({ coopname: this.coopname });
      const targetEnv = input.env ?? existing?.sber_env ?? SberEnvironment.PRODUCTION;
      const envChanged = Boolean(existing && existing.sber_env !== targetEnv);
      const patch = this.buildCredentialsPatch(existing, { ...input, env: targetEnv }, accountNumber, pollIntervalMinutes);
      const saved = await store.save(patch);
      if (envChanged) {
        this.httpClient.destroyCachedAgent();
      }
      this.logger.info(
        `Сохранены настройки Sber API для кооператива ${this.coopname} (среда: ${saved.sber_env}, счёт: ***${accountNumber.slice(-4)})`
      );
      return saved;
    });
  }

  private buildCredentialsPatch(
    existing: SberpollCredentialsRecord | null,
    input: ConfigureSberCredentialsInput & { env: SberEnvironment },
    accountNumber: string,
    pollIntervalMinutes: number
  ): Partial<SberpollCredentialsRecord> {
    const now = new Date();
    const envChanged = Boolean(existing && existing.sber_env !== input.env);
    const accountChanged = Boolean(existing?.sber_account_number && existing.sber_account_number !== accountNumber);

    const patch: Partial<SberpollCredentialsRecord> = {
      ...(existing ? { id: existing.id } : {}),
      coopname: this.coopname,
      sber_env: input.env,
      sber_account_number: accountNumber,
      poll_interval_minutes: pollIntervalMinutes,
    };

    if (envChanged || accountChanged) {
      Object.assign(patch, {
        sber_access_token_enc: null,
        sber_access_token_expires_at: null,
        sber_refresh_token_enc: null,
        sber_refresh_token_expires_at: null,
        sber_token_scope: null,
        sber_has_excessive_scopes: false,
      });
    }
    if (envChanged) {
      Object.assign(patch, {
        sber_client_id_enc: null,
        sber_client_secret_enc: null,
        sber_client_secret_rotated_at: null,
        sber_p12_enc: null,
        sber_p12_passphrase_enc: null,
        sber_p12_expires_at: null,
        sber_p12_subject_cn: null,
        sber_p12_sha256: null,
      });
    }

    this.applySecretInputFields(patch, input, now);
    return patch;
  }

  private applySecretInputFields(
    patch: Partial<SberpollCredentialsRecord>,
    input: ConfigureSberCredentialsInput,
    now: Date
  ): void {
    if (input.clientId?.trim()) patch.sber_client_id_enc = this.encrypt(input.clientId.trim());
    if (input.clientSecret?.trim()) {
      patch.sber_client_secret_enc = this.encrypt(input.clientSecret.trim());
      patch.sber_client_secret_rotated_at = now;
    }
    if (input.accessToken?.trim()) {
      patch.sber_access_token_enc = this.encrypt(input.accessToken.trim());
      patch.sber_access_token_expires_at = new Date(now.getTime() + DEFAULT_ACCESS_TOKEN_TTL_SEC * 1000);
    }
    if (input.refreshToken?.trim()) {
      patch.sber_refresh_token_enc = this.encrypt(input.refreshToken.trim());
      patch.sber_refresh_token_expires_at = new Date(now.getTime() + DEFAULT_REFRESH_TOKEN_TTL_DAYS * DAY_MS);
    }
    if (input.tokenScope !== undefined) {
      patch.sber_token_scope = input.tokenScope.trim() || null;
      patch.sber_has_excessive_scopes = hasForbiddenWriteScopes(input.tokenScope);
    }
  }

  /** Загрузить и проверить клиентский сертификат `.p12` + пароль, сохранить в зашифрованном виде. */
  async uploadCertificate(p12Base64: string, passphrase: string): Promise<SberpollCredentialsRecord> {
    const cleanBase64 = p12Base64.trim().replace(/^data:[^;]+;base64,/, '');
    const pfx = Buffer.from(cleanBase64, 'base64');
    const parsed = parseP12InMemory(pfx, passphrase);

    return this.repository.withAuthLock(this.coopname, async (store) => {
      const existing = await store.findOne({ coopname: this.coopname });
      const patch: Partial<SberpollCredentialsRecord> = {
        ...(existing ? { id: existing.id } : {}),
        coopname: this.coopname,
        sber_env: existing?.sber_env ?? SberEnvironment.PRODUCTION,
        sber_account_number: existing?.sber_account_number ?? '',
        poll_interval_minutes: existing?.poll_interval_minutes ?? 5,
        sber_p12_enc: this.encrypt(cleanBase64),
        sber_p12_passphrase_enc: this.encrypt(passphrase),
        sber_p12_expires_at: parsed.expiresAt,
        sber_p12_subject_cn: parsed.subjectCn,
        sber_p12_sha256: parsed.sha256,
      };

      const saved = await store.save(patch);
      // Сбрасываем кэш mTLS-агента, чтобы следующие запросы сразу использовали новый сертификат.
      this.httpClient.destroyCachedAgent();
      this.logger.info(
        `Загружен mTLS-сертификат .p12 (${parsed.subjectCn}, действует до ${parsed.expiresAt.toISOString()})`
      );
      return saved;
    });
  }

  /** Сформировать защищённую ссылку для входа через СберБизнес ID (только Read-Only scope). */
  async createOAuthAuthorizeUrl(redirectUri: string): Promise<SberOAuthAuthorizeUrlResult> {
    const creds = await this.repository.findCredentials(this.coopname);
    this.assertOAuthPrerequisites(creds);
    const cleanRedirectUri = validateRedirectUri(redirectUri, creds.sber_env);

    const clientId = this.decrypt(creds.sber_client_id_enc!);
    const nonce = randomBytes(12).toString('hex');
    const statePayload: SberOAuthStatePayload = {
      c: this.coopname,
      r: cleanRedirectUri,
      t: Date.now(),
      n: nonce,
    };
    const encryptedState = Buffer.from(this.cipher.encrypt(JSON.stringify(statePayload)), 'utf-8').toString('base64url');
    const authorizeUrl = buildSberReadOnlyOAuthUrl({
      env: creds.sber_env,
      clientId,
      redirectUri: cleanRedirectUri,
      oauthState: encryptedState,
      nonce,
    });
    return { authorizeUrl, redirectUri: cleanRedirectUri };
  }

  /** Обменять одноразовый код СберБизнес ID на access_token и refresh_token по mTLS. */
  async completeOAuthAuthorization(params: {
    code: string;
    oauthState: string;
    redirectUri: string;
  }): Promise<SberpollCredentialsRecord> {
    const code = params.code.trim();
    if (!code) {
      throw DomainError.badRequest('SBERPOLL_OAUTH_EXCHANGE_FAILED');
    }

    return this.repository.withAuthLock(this.coopname, async (store) => {
      const current = await store.findOne({ coopname: this.coopname });
      this.assertOAuthPrerequisites(current);
      const cleanRedirectUri = validateRedirectUri(params.redirectUri, current.sber_env);
      this.verifyAndConsumeOAuthState(params.oauthState, cleanRedirectUri);

      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: this.decrypt(current.sber_client_id_enc!),
        client_secret: this.decrypt(current.sber_client_secret_enc!),
        redirect_uri: cleanRedirectUri,
      });

      const response = await this.httpClient.request<SberOAuthTokenResponse>({
        env: current.sber_env,
        path: '/ic/sso/api/v2/oauth/token',
        method: 'POST',
        mtls: this.extractMtls(current),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        data: form.toString(),
      });

      if (!response.data?.access_token) {
        throw DomainError.internal('SBERPOLL_OAUTH_EXCHANGE_FAILED');
      }

      const patch = this.buildTokenUpdatePatch(current, response.data);
      const saved = await store.save(patch);
      this.logger.info('Авторизация через СберБизнес ID завершена, токены сохранены в зашифрованном виде');
      return saved;
    });
  }

  private assertOAuthPrerequisites(
    creds: SberpollCredentialsRecord | null
  ): asserts creds is SberpollCredentialsRecord {
    if (
      !creds ||
      !creds.sber_account_number ||
      !creds.sber_client_id_enc ||
      !creds.sber_client_secret_enc ||
      !creds.sber_p12_enc ||
      !creds.sber_p12_passphrase_enc ||
      !creds.sber_p12_sha256
    ) {
      throw DomainError.badRequest('SBERPOLL_OAUTH_PREREQUISITES_MISSING');
    }
  }

  private verifyAndConsumeOAuthState(encodedState: string, expectedRedirectUri: string): void {
    const now = Date.now();
    for (const [nonce, expiresAt] of this.consumedOAuthNonces.entries()) {
      if (expiresAt <= now) this.consumedOAuthNonces.delete(nonce);
    }

    let payload: SberOAuthStatePayload;
    try {
      const cipherText = Buffer.from(encodedState.trim(), 'base64url').toString('utf-8');
      payload = JSON.parse(this.cipher.decrypt(cipherText)) as SberOAuthStatePayload;
    } catch {
      throw DomainError.badRequest('SBERPOLL_OAUTH_STATE_INVALID');
    }

    const expired = typeof payload.t !== 'number' || now - payload.t > OAUTH_STATE_TTL_MS;
    const replayed = !payload.n || this.consumedOAuthNonces.has(payload.n);
    if (payload.c !== this.coopname || payload.r !== expectedRedirectUri || expired || replayed) {
      throw DomainError.badRequest('SBERPOLL_OAUTH_STATE_INVALID');
    }
    this.consumedOAuthNonces.set(payload.n, payload.t + OAUTH_STATE_TTL_MS);
  }

  /**
   * Получить валидную сессию (актуальный `access_token` и расшифрованный в памяти mTLS-контейнер).
   * При необходимости обновляет `access_token` и выполняет 30-дневную ротацию `client_secret` под advisory lock.
   */
  async getValidSession(options?: { forceRefreshToken?: boolean }): Promise<ActiveSberSession> {
    let creds = await this.repository.findCredentials(this.coopname);
    this.assertCredentialsReady(creds);

    if (this.shouldRefreshAccessToken(creds, Boolean(options?.forceRefreshToken)) && creds.sber_refresh_token_enc) {
      creds = await this.refreshAccessTokenLocked(Boolean(options?.forceRefreshToken));
    }

    creds = await this.tryRotateClientSecretIfDue(creds);

    if (!creds.sber_access_token_enc) {
      throw DomainError.badRequest('SBERPOLL_NOT_CONFIGURED');
    }

    return {
      env: creds.sber_env,
      accountNumber: creds.sber_account_number,
      accessToken: this.decrypt(creds.sber_access_token_enc),
      mtls: this.extractMtls(creds),
    };
  }

  /** Обновить access_token и refresh_token под PostgreSQL advisory lock (с double-check). */
  async refreshAccessTokenLocked(force = false): Promise<SberpollCredentialsRecord> {
    return this.repository.withAuthLock(this.coopname, async (store) => {
      const current = await store.findOne({ coopname: this.coopname });
      this.assertCredentialsReady(current);

      if (!this.shouldRefreshAccessToken(current, force)) {
        return current;
      }

      const tokenData = await this.requestRefreshedToken(current);
      const updatedPatch = this.buildTokenUpdatePatch(current, tokenData);
      const saved = await store.save(updatedPatch);
      this.logger.info('Токен доступа Sber API успешно обновлён');
      return saved;
    });
  }

  private shouldRefreshAccessToken(creds: SberpollCredentialsRecord, force: boolean): boolean {
    if (force || !creds.sber_access_token_enc || !creds.sber_access_token_expires_at) {
      return true;
    }
    return creds.sber_access_token_expires_at.getTime() - Date.now() < ACCESS_TOKEN_REFRESH_BUFFER_MS;
  }

  private async tryRotateClientSecretIfDue(creds: SberpollCredentialsRecord): Promise<SberpollCredentialsRecord> {
    const rotatedAt = creds.sber_client_secret_rotated_at;
    if (!rotatedAt || Date.now() - rotatedAt.getTime() < CLIENT_SECRET_ROTATION_DAYS * DAY_MS) {
      return creds;
    }
    try {
      return await this.rotateClientSecretLocked();
    } catch (err: unknown) {
      const msg = sanitizeSberSecretText(err instanceof Error ? err.message : String(err));
      this.logger.warn(`Ошибка плановой ротации client_secret: ${msg}`);
      await this.recordSecretRotationFailure(creds.sber_account_number);
      return creds;
    }
  }

  private async recordSecretRotationFailure(accountNumber: string): Promise<void> {
    if (!accountNumber || typeof this.repository.findSyncState !== 'function') return;
    const state = await this.repository.findSyncState(accountNumber);
    await this.repository
      .saveSyncState({
        account_number: accountNumber,
        last_modify_date: state?.last_modify_date ?? null,
        last_full_reconcile_date: state?.last_full_reconcile_date ?? null,
        last_success_at: state?.last_success_at ?? null,
        last_error_code: 'SBERPOLL_SECRET_ROTATION_FAILED',
        last_error_at: new Date(),
        consecutive_failures: (state?.consecutive_failures ?? 0) + 1,
      })
      .catch(() => undefined);
  }

  private async requestRefreshedToken(current: SberpollCredentialsRecord): Promise<SberOAuthTokenResponse> {
    if (!current.sber_refresh_token_enc || !current.sber_client_id_enc || !current.sber_client_secret_enc) {
      throw DomainError.badRequest('SBERPOLL_REFRESH_TOKEN_MISSING');
    }

    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: this.decrypt(current.sber_client_id_enc),
      client_secret: this.decrypt(current.sber_client_secret_enc),
      refresh_token: this.decrypt(current.sber_refresh_token_enc),
    });

    const response = await this.httpClient.request<SberOAuthTokenResponse>({
      env: current.sber_env,
      path: '/ic/sso/api/v2/oauth/token',
      method: 'POST',
      mtls: this.extractMtls(current),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      data: form.toString(),
    });

    if (!response.data?.access_token) {
      throw DomainError.internal('SBERPOLL_TOKEN_REFRESH_FAILED');
    }
    return response.data;
  }

  private buildTokenUpdatePatch(
    current: SberpollCredentialsRecord,
    tokenData: SberOAuthTokenResponse
  ): Partial<SberpollCredentialsRecord> {
    const ttlSec = Number(tokenData.expires_in) > 0 ? Number(tokenData.expires_in) : DEFAULT_ACCESS_TOKEN_TTL_SEC;
    const patch: Partial<SberpollCredentialsRecord> = {
      id: current.id,
      coopname: current.coopname,
      sber_access_token_enc: this.encrypt(tokenData.access_token),
      sber_access_token_expires_at: new Date(Date.now() + ttlSec * 1000),
    };
    if (tokenData.refresh_token) {
      patch.sber_refresh_token_enc = this.encrypt(tokenData.refresh_token);
      patch.sber_refresh_token_expires_at = new Date(Date.now() + DEFAULT_REFRESH_TOKEN_TTL_DAYS * DAY_MS);
    }
    if (tokenData.scope) {
      patch.sber_token_scope = tokenData.scope.trim();
      patch.sber_has_excessive_scopes = hasForbiddenWriteScopes(tokenData.scope);
    }
    return patch;
  }

  /** Выполнить 30-дневную ротацию client_secret под PostgreSQL advisory lock. */
  async rotateClientSecretLocked(): Promise<SberpollCredentialsRecord> {
    return this.repository.withAuthLock(this.coopname, async (store) => {
      const current = await store.findOne({ coopname: this.coopname });
      this.assertCredentialsReady(current);

      const now = Date.now();
      if (
        current.sber_client_secret_rotated_at &&
        now - current.sber_client_secret_rotated_at.getTime() < CLIENT_SECRET_ROTATION_DAYS * DAY_MS
      ) {
        return current;
      }

      if (!current.sber_client_id_enc || !current.sber_client_secret_enc || !current.sber_access_token_enc) {
        throw DomainError.badRequest('SBERPOLL_NOT_CONFIGURED');
      }

      const clientId = this.decrypt(current.sber_client_id_enc);
      const oldSecret = this.decrypt(current.sber_client_secret_enc);
      const accessToken = this.decrypt(current.sber_access_token_enc);
      const mtls = this.extractMtls(current);

      const response = await this.httpClient.request<SberChangeSecretResponse>({
        env: current.sber_env,
        path: '/v1/change-client-secret',
        method: 'POST',
        mtls,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        data: {
          client_id: clientId,
          client_secret: oldSecret,
        },
      });

      const nextSecret = response.data?.client_secret || response.data?.clientSecret;
      if (!nextSecret) {
        throw DomainError.internal('SBERPOLL_SECRET_ROTATION_FAILED');
      }

      const saved = await store.save({
        id: current.id,
        coopname: current.coopname,
        sber_client_secret_enc: this.encrypt(nextSecret),
        sber_client_secret_rotated_at: new Date(),
      });
      this.logger.info('Плановая ротация client_secret Sber API выполнена успешно');
      return saved;
    });
  }

  private assertCredentialsReady(
    creds: SberpollCredentialsRecord | null
  ): asserts creds is SberpollCredentialsRecord {
    if (
      !creds ||
      !creds.sber_account_number ||
      !creds.sber_p12_enc ||
      !creds.sber_p12_passphrase_enc ||
      !creds.sber_p12_sha256
    ) {
      throw DomainError.badRequest('SBERPOLL_NOT_CONFIGURED');
    }
  }

  private extractMtls(creds: SberpollCredentialsRecord): SberMtlsMaterial {
    const p12Base64 = this.decrypt(creds.sber_p12_enc!);
    const passphrase = this.decrypt(creds.sber_p12_passphrase_enc!);
    return {
      pfx: Buffer.from(p12Base64, 'base64'),
      passphrase,
      sha256: creds.sber_p12_sha256!,
    };
  }

  private encrypt(plaintext: string): string {
    return `enc:${this.cipher.encrypt(plaintext)}`;
  }

  private decrypt(stored: string): string {
    const value = stored.startsWith('enc:') ? stored.slice(4) : stored;
    return this.cipher.decrypt(value);
  }
}
