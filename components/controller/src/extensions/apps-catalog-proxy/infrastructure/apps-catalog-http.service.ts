import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InnerKeyPermission, VAULT_PORT, type IVaultPort } from '@coopenomics/innercoop';
import { PrivateKey } from '@wharfkit/antelope';
import axios, { type AxiosInstance, AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { ConfigService } from '@nestjs/config';
import { platformSettings } from '@coopenomics/extension-kit';
import { t } from '../i18n';

/** Код HTTP и текст отказа каталога: тело ответа, если оно есть, иначе сообщение ошибки. */
function failureOf(err: unknown): { status: number | undefined; detail: string } {
  const response = (err as AxiosError).response;
  const data = response?.data;
  let detail: string;
  if (typeof data === 'object' && data) detail = JSON.stringify(data);
  else detail = err instanceof Error ? err.message : String(err);
  return { status: response?.status, detail };
}

/** Коды отказа каталога приложений, по которым ядро меняет своё поведение. */
enum CatalogRefusalCode {
  /** Издатель не назначил цену — выпуск не активируется. */
  PRICING_NOT_SET = 'PRICING_NOT_SET',
}

/** Код отказа каталога (`error.code` в теле ответа); `undefined` — тела с кодом нет. */
function catalogErrorCode(err: unknown): string | undefined {
  const data = (err as AxiosError<{ error?: { code?: unknown } }>).response?.data;
  const code = typeof data === 'object' && data ? data.error?.code : undefined;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Достать `exp` (мс) из JWT без проверки подписи — нужен только для
 * планирования обновления токена, доверие к содержимому даёт catalog-delivery.
 * `null`, если токен не разбирается или `exp` отсутствует.
 */
function decodeJwtExpMs(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      exp?: unknown;
    };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

interface PublicPackageWireFormat {
  package_id: string;
  owner_username: string;
  compatible_subnets: string[];
  last_active_version: string | null;
}

/** Публичный запрос к приложению каталога: вебхук внешней службы, лента календаря. */
export interface AppPublicRequest {
  method: string;
  /** Строка запроса вместе с `?`, либо пусто. */
  search: string;
  /** Заголовки, которые передаются приложению. */
  headers: Record<string, string>;
  body?: Buffer;
  forwardedFor?: string;
}

export interface AppPublicResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/** Заголовки ответа приложения, которые получает внешняя служба. */
// location — переадресация входа с картой кооператора в сеть карт и обратно на стол (487-41).
const APP_PUBLIC_RESPONSE_HEADERS = ['content-type', 'content-disposition', 'cache-control', 'etag', 'last-modified', 'location'];

/** Ход установки у оркестратора: шаги идущих установок и последние неудачи. */
export interface OrchestratorInstallProgress {
  installing: Array<{ packageId: string; version: string | null; phase: string; startedAt: string }>;
  failures: Array<{ packageId: string; version: string; reason: string; at: string }>;
}

export interface AppsCatalogPackage {
  packageId: string;
  publisher: string;
  compatibleSubnets: string[];
  lastActiveVersion: string | null;
}

export interface RegisterPackageInput {
  packageId: string;
  ownerUsername: string;
  compatibleSubnets: string[];
  /** Optional. Если не передан — генерируется uuidv4. */
  requestId?: string;
}

export type RegisterPackageOutcome =
  | { status: 'applied'; requestId: string }
  | { status: 'conflict'; requestId: string; error: string }
  | { status: 'failed'; requestId: string; error: string };

export interface CreateReleaseInput {
  packageId: string;
  version: string;
  /** Кратко, что изменилось — уходит в заявку на модерацию. */
  brief?: string;
  requestId?: string;
}

/**
 * 487-27: релиз подаётся tenant-путём catalog-delivery `POST /v1/releases`.
 * `applied` — пакет доверенный, релиз активирован сразу; `queued` —
 * первый релиз пакета, ждёт модератора; `notPublished` — версии нет в
 * реестре (сначала `npm publish`); `conflict` — версия уже подана.
 */
export type CreateReleaseOutcome =
  | { status: 'applied'; requestId: string; moderationId: string }
  | { status: 'queued'; requestId: string; moderationId: string }
  | { status: 'notPublished'; requestId: string; error: string }
  | { status: 'conflict'; requestId: string; error: string }
  | { status: 'invalidManifest'; requestId: string; error: string }
  | { status: 'failed'; requestId: string; error: string };

/** Publisher-токен издателя-пайщика (487-27), как отдаёт catalog-delivery. */
export interface PublisherTokenWire {
  id: string;
  username: string;
  /** Пакеты ключа (487-37: ключ на несколько пакетов либо на все). */
  package_ids: string[];
  /** Ключ на все пакеты издателя: узел добавляет в него новые пакеты. */
  all_packages: boolean;
  label: string;
  token_prefix: string;
  created_by: string;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
}

export interface CreatePublisherTokenInput {
  username: string;
  /** Пакеты ключа. У ключа «на все» — текущие пакеты издателя. */
  packageIds: string[];
  /** Ключ на все пакеты издателя. */
  allPackages: boolean;
  label: string;
  createdBy: string;
  expiresInDays?: number;
}

export type CreatePublisherTokenOutcome =
  | { status: 'created'; token: string; record: PublisherTokenWire }
  | { status: 'failed'; error: string };

export type ModerationStatus =
  | 'SUBMITTED'
  | 'WITHDRAWN'
  | 'APPROVED'
  | 'APPROVED_PENDING_CHAIN'
  | 'REJECTED';

/** Цена пакета издателя, как её отдаёт catalog-delivery. */
interface DeveloperPricingWire {
  package_id: string;
  monthly_rub: number | null;
  trial_days: number;
  last_active_version: string | null;
  /** Пакет записан в каталоге (подан первый выпуск). */
  in_catalog?: boolean;
  updated_at: string | null;
}

/** Цена пакета издателя. */
export interface DeveloperPricingRow {
  packageId: string;
  rubPerMonth: number | null;
  trialDays: number;
  lastActiveVersion: string | null;
  /** Пакет записан в каталоге: подан первый выпуск. */
  inCatalog: boolean;
  updatedAt: string | null;
}

/** Исход назначения цены: применено либо отказ каталога с его кодом. */
export type SetDeveloperPricingOutcome =
  | { status: 'applied'; pricing: DeveloperPricingRow }
  | { status: 'failed'; code: string | undefined };

function toDeveloperPricingRow(w: DeveloperPricingWire): DeveloperPricingRow {
  return {
    packageId: w.package_id,
    rubPerMonth: w.monthly_rub,
    trialDays: w.trial_days,
    lastActiveVersion: w.last_active_version,
    inCatalog: w.in_catalog ?? true,
    updatedAt: w.updated_at,
  };
}

export interface ModerationRequestRow {
  id: string;
  packageId: string;
  version: string;
  scope: unknown;
  brief: string;
  releaseType: 'full' | 'canary';
  status: ModerationStatus;
  submittedBy: string;
  submittedAt: string;
  updatedAt: string;
  requiresOverride: boolean;
  /** Цена приложения, ₽ в месяц; `null` — издатель цену не назначил. */
  rubPerMonth: number | null;
  trialDays: number;
}

interface ModerationRequestWireFormat {
  id: string;
  package_id: string;
  version: string;
  scope: unknown;
  brief: string;
  release_type: 'full' | 'canary';
  status: ModerationStatus;
  submitted_by: string;
  submitted_at: string;
  updated_at: string;
  requires_override: boolean;
  monthly_rub?: number | null;
  trial_days?: number;
}

export type ReleaseScopeInput =
  | { type: 'all' }
  | { type: 'empty' }
  | { type: 'subnets'; subnets: string[] }
  | { type: 'cooperatives'; coopnames: string[] };

export interface ApproveModerationInput {
  moderationId: string;
  scope: ReleaseScopeInput;
  override?: boolean;
  requestId?: string;
}

export type ApproveModerationOutcome =
  | {
      status: 'applied';
      requestId: string;
      packageId: string;
      version: string;
    }
  | {
      status: 'pendingChain';
      requestId: string;
      error: string;
    }
  | {
      status: 'conflict';
      requestId: string;
      error: string;
    }
  | {
      status: 'requiresOverride';
      requestId: string;
      error: string;
    }
  | {
      status: 'failed';
      requestId: string;
      error: string;
    };

export interface RejectModerationInput {
  moderationId: string;
  reason: string;
  requestId?: string;
}

export type RejectModerationOutcome =
  | { status: 'applied'; requestId: string }
  | { status: 'conflict'; requestId: string; error: string }
  | { status: 'failed'; requestId: string; error: string };

/**
 * Метаданные фронт-части из volume-кэша orchestrator'а (E12-2):
 * только пакеты, реально установленные у кооператива, sha256 проверен
 * orchestrator'ом перед записью в кэш.
 */
/** Права ядра, которые просит версия пакета, и сама версия. */
export interface AppRequestedRights {
  version: string | null;
  ports: string[];
  chainActions: string[];
}

/** О пакете каталога: тексты действующей версии и издатель (487-42). */
export interface CatalogPackageAbout {
  version: string | null;
  title: string | null;
  description: string | null;
  catalogMd: string | null;
  installMd: string | null;
  publisher: string;
}

/** Ответ каталога «о пакете» в именах полей каталога. */
interface PackageAboutWire {
  version?: string | null;
  title?: string | null;
  description?: string | null;
  catalog_md?: string | null;
  install_md?: string | null;
  publisher?: string;
}

/** Ответ каталога «о пакете» → тексты узла; издателя нет — scope пакета. */
function aboutOfWire(packageId: string, wire: PackageAboutWire): CatalogPackageAbout {
  return {
    version: wire.version ?? null,
    title: wire.title ?? null,
    description: wire.description ?? null,
    catalogMd: wire.catalog_md ?? null,
    installMd: wire.install_md ?? null,
    publisher: wire.publisher || packageId.replace(/^@/, '').split('/')[0] || '',
  };
}

/** `@voskhod/exampleapp` → `voskhod/exampleapp` для адреса маршрута оркестратора. */
function orchestratorPackagePath(packageId: string): string {
  const [scope, name] = packageId.replace(/^@/, '').split('/');
  return `${encodeURIComponent(scope ?? '')}/${encodeURIComponent(name ?? '')}`;
}

/** Ответа оркестратора в режиме разработки ждём дольше: первая сборка из исходников. */
const DEV_REQUEST_TIMEOUT_MS = 300_000;

/** Текст отказа оркестратора: сообщение его ответа либо ошибка связи. */
function orchestratorRefusal(err: unknown): string {
  const data = (err as AxiosError<{ message?: unknown }>).response?.data;
  const message = data && typeof data === 'object' ? data.message : undefined;
  if (typeof message === 'string') return message;
  if (Array.isArray(message)) return message.join('; ');
  return err instanceof Error ? err.message : String(err);
}

export interface InstalledFrontendMeta {
  packageId: string;
  scope: string;
  name: string;
  version: string;
  sha256: string;
  cachedAt: string;
  /**
   * Права пайщика на страницы стола приложения-наследника встроенного
   * расширения (487-46): ядро получает их у приложения. Нет — пакет не наследник.
   */
  grants?: string[];
  /**
   * Права рамки из манифеста действующей версии (`maps.yandex`): стол
   * передаёт по ним рамке ключ службы. Нет — рамка закрыта.
   */
  frameCapabilities?: string[];
}

/** install.js из кэша orchestrator'а + заголовки целостности. */
export interface InstalledInstallScript {
  code: string;
  sha256: string | null;
  version: string | null;
}

/**
 * HTTP-клиент к catalog-operator (apps-catalog) для Story 9.5.b. Защищён admin-API
 * ключом из env (APPS_CATALOG_OPERATOR_API_KEY). Используется только сервером —
 * ключ в браузер не утекает.
 *
 * Degraded mode: если APPS_CATALOG_OPERATOR_URL / APPS_CATALOG_OPERATOR_API_KEY не заданы —
 * возвращает пустой список вместо ошибки, чтобы dev-окружение без
 * apps-catalog (или CI без сети) не валило desktop boot.
 */
/**
 * Как часто ядро передаёт оркестратору tenant JWT каталога — раз в минуту.
 *
 * Оркестратор держит токен в памяти и после своего перезапуска остаётся без
 * него: подписки не опрашиваются, приложения не ставятся и не снимаются,
 * пока ядро не передаст токен снова. При периоде в 10 минут перезапуск
 * оркестратора останавливал установку на те же 10 минут (найдено 25.11.2026
 * на стенде). Минута ограничивает простой; сам токен берётся из кэша ядра и
 * у каталога перевыпускается, только когда до истечения остаётся меньше
 * двух периодов передачи (каталог выдаёт его на 30 минут).
 */
/** Срок памяти ответа о допуске к столу разработчика: список меняет оператор каталога редко. */
const DEVELOPER_ACCESS_TTL_MS = 5 * 60_000;
/** Повтор вопроса о допуске после отказа связи с каталогом. */
const DEVELOPER_ACCESS_RETRY_MS = 10_000;
const ORCHESTRATOR_TOKEN_PUSH_MS = 60_000;
const ORCHESTRATOR_TOKEN_RETRY_MS = 60_000;

/** Файл фронта из исходников: ответ dev-сервера Vite с его заголовками кэша. */
export interface DevFrontendFile {
  status: number;
  content: Buffer;
  contentType: string;
  /** `immutable` у библиотек с меткой версии, `no-cache` у своих модулей. */
  cacheControl?: string;
  /** Метка содержимого: браузер сверяет модуль и получает 304 без тела. */
  etag?: string;
}

@Injectable()
export class AppsCatalogHttpService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AppsCatalogHttpService.name);
  private readonly client: AxiosInstance | null;
  /**
   * Отдельный клиент для catalog-delivery (tenant-scoped endpoints). Базовый URL
   * и tenant JWT отличаются от catalog-operator: catalog-operator — admin API key
   * кооператива-оператора (voskhod); catalog-delivery — JWT кооператива-партнёра,
   * выписанный catalog-operator'ом отдельно.
   */
  private readonly authClient: AxiosInstance | null;
  /**
   * Клиент к orchestrator'у контура (E12-3): список установленных
   * фронтов и install.js из его volume-кэша. Без auth-заголовков —
   * orchestrator доступен только внутри docker-сети контура.
   */
  private readonly orchestratorClient: AxiosInstance | null;

  /**
   * Кэш авто-выпущенного tenant JWT (catalog-delivery выдаёт их на 30 минут) и
   * его `exp` в миллисекундах. Обновляется лениво в
   * {@link ensureTenantJwt} с минутным запасом до истечения.
   */
  private tenantJwt: string | null = null;
  private tenantJwtExpMs = 0;
  /** Когда оркестратор последний раз получил токен; 0 — ещё не получил. */
  private tokenPushedAt = 0;

  /**
   * Настройки расширения — из env через ConfigService (как у chatcoop), а не
   * из `~/config/config` ядра: за границей контейнера этого пути нет. Имена
   * переменных и их валидация по-прежнему объявлены в zod-схеме ядра.
   */
  private readonly settings: {
    catalogUrl: string | undefined;
    catalogApiKey: string | undefined;
    authUrl: string | undefined;
    tenantJwt: string | undefined;
    orchestratorUrl: string | undefined;
    serverSecret: string | undefined;
    publicUrl: string | undefined;
  };

  constructor(
    configService: ConfigService,
    @Inject(VAULT_PORT) private readonly vault: IVaultPort,
  ) {
    const env = (name: string): string | undefined => {
      const value = configService.get<string>(name);
      return value === undefined || value === '' ? undefined : value;
    };
    this.settings = {
      catalogUrl: env('APPS_CATALOG_OPERATOR_URL'),
      catalogApiKey: env('APPS_CATALOG_OPERATOR_API_KEY'),
      authUrl: env('APPS_CATALOG_DELIVERY_URL'),
      tenantJwt: env('APPS_CATALOG_TENANT_JWT'),
      orchestratorUrl: env('ORCHESTRATOR_URL'),
      publicUrl: env('APPS_CATALOG_PUBLIC_URL'),
      serverSecret: env('SERVER_SECRET'),
    };
    this.client = this.createAdminClient();
    this.authClient = this.createAuthClient();
    this.orchestratorClient = this.createOrchestratorClient();
  }

  /** Клиент catalog-operator под admin API-ключом; без адреса и ключа — режим деградации. */
  private createAdminClient(): AxiosInstance | null {
    const { catalogUrl, catalogApiKey } = this.settings;
    if (catalogUrl && catalogApiKey) {
      return axios.create({
        baseURL: catalogUrl,
        timeout: 5000,
        headers: { Authorization: `Bearer ${catalogApiKey}` },
      });
    }
    this.logger.warn(
      'APPS_CATALOG_OPERATOR_URL/APPS_CATALOG_OPERATOR_API_KEY не заданы — узел кооператива: перечень приложений строится по предложениям провайдера, модерация каталога недоступна',
    );
    return null;
  }

  /** Клиент catalog-delivery под tenant JWT кооператива; без адреса и ключа — режим деградации. */
  private createAuthClient(): AxiosInstance | null {
    const { authUrl, tenantJwt } = this.settings;
    if (!authUrl) {
      this.logger.warn(
        'APPS_CATALOG_DELIVERY_URL не задан — subscribe mutation в degraded mode',
      );
      return null;
    }
    const authClient = axios.create({ baseURL: authUrl, timeout: 5000 });
    // Tenant JWT живёт 30 минут — статический токен из env умирает
    // через полчаса после деплоя. Поэтому заголовок ставится
    // interceptor'ом: статический APPS_CATALOG_TENANT_JWT (если задан —
    // отладочный режим) или авто-выпущенный через challenge→verify
    // подписью ключа входа в каталог из хранилища узла, с кэшем и
    // обновлением по истечении.
    authClient.interceptors.request.use(async (req) => {
      let jwt: string;
      try {
        jwt = tenantJwt ?? (await this.ensureTenantJwt());
      } catch (err) {
        // Отказ выпуска токена — не ответ на этот запрос. Ошибка axios с 401
        // от проверки подписи дошла бы до обработчика ответов ниже, и тот
        // повторял бы уже запрос проверки — тем же клиентом и тем же
        // перехватчиком, без конца (29.11.2026: 72 тысячи запросов к каталогу
        // за 5 минут, пока каталог не знал кооператива).
        throw new Error(t('appsCatalogProxy.catalog.tenantTokenFailed', { detail: failureOf(err).detail }));
      }
      req.headers.Authorization = `Bearer ${jwt}`;
      return req;
    });
    // 401 на выпущенный токен: каталог сменил ключ подписи или отозвал токены
    // кооператива. Кэш сбрасывается, запрос повторяется один раз со свежим
    // токеном, а оркестратор получает новый токен на ближайшем такте — иначе
    // узел до получаса ходил бы с мёртвым токеном.
    authClient.interceptors.response.use(undefined, async (error: unknown) => {
      const failed = error as { response?: { status?: number }; config?: InternalAxiosRequestConfig & { tenantRetried?: boolean } };
      const req = failed.config;
      if (failed.response?.status !== 401 || tenantJwt || !req || req.tenantRetried) throw error;
      req.tenantRetried = true;
      this.tenantJwt = null;
      this.tenantJwtExpMs = 0;
      this.tokenPushedAt = 0;
      return authClient.request(req);
    });
    return authClient;
  }

  /** Клиент оркестратора контура; без адреса install.js отдаётся напрямую из catalog-operator. */
  private createOrchestratorClient(): AxiosInstance | null {
    if (this.settings.orchestratorUrl) {
      // Служебные маршруты оркестратора принимают только секрет узла (487-37):
      // оркестратор виден из сети приложений, и без секрета приложение вызывало бы их само.
      const headers = this.settings.serverSecret ? { 'server-secret': this.settings.serverSecret } : undefined;
      return axios.create({ baseURL: this.settings.orchestratorUrl, timeout: 5000, headers });
    }
    this.logger.warn(
      'ORCHESTRATOR_URL не задан — install.js отдаётся напрямую из catalog-operator без фильтра установленности (degraded)',
    );
    return null;
  }

  /** Оркестратор получает токен сразу при старте, не дожидаясь первого такта. */
  onApplicationBootstrap(): void {
    void this.pushCatalogTokenToOrchestrator();
  }

  /**
   * Передать оркестратору tenant JWT каталога (Архитектура v5, 487-34).
   *
   * Оркестратор узнаёт подписки кооператива и скачивает пакеты из
   * catalog-delivery от имени кооператива. Ключа входа в каталог у него нет:
   * ключ живёт в хранилище ядра, и ядро отдаёт оркестратору только выпущенный
   * этим ключом токен с ограниченным сроком. Направление — от ядра к
   * оркестратору: токен не лежит на маршруте, который мог бы спросить любой
   * контейнер сети расширений.
   *
   * Сбой не роняет ядро: оркестратор доработает на прежнем токене, следующий
   * такт повторит передачу.
   */
  @Interval(ORCHESTRATOR_TOKEN_RETRY_MS) // timing: schedule — передача токена раз в минуту: оркестратор после перезапуска ждёт его не дольше минуты
  async pushCatalogTokenToOrchestrator(): Promise<void> {
    if (!this.orchestratorClient || !this.settings.authUrl) return;
    // Запас в 5 с: такт и период равны, без запаса дрожание таймера
    // пропускало бы каждую вторую передачу.
    if (Date.now() - this.tokenPushedAt < ORCHESTRATOR_TOKEN_PUSH_MS - 5_000) return;
    try {
      // Оркестратор держит переданный токен до следующей передачи: токен
      // обязан прожить этот промежуток, иначе опрос каталога получает 401.
      const token =
        this.settings.tenantJwt ??
        (await this.ensureTenantJwt(ORCHESTRATOR_TOKEN_PUSH_MS + ORCHESTRATOR_TOKEN_RETRY_MS));
      await this.orchestratorClient.put('/v1/internal/catalog/tenant-token', { token });
      this.tokenPushedAt = Date.now();
    }
    catch (err) {
      this.logger.warn(`tenant JWT каталога оркестратору не передан: ${failureOf(err).detail}`);
    }
  }

  /** Сконфигурирован ли orchestrator-источник (E12-3 fallback-решение в контроллере). */
  get orchestratorConfigured(): boolean {
    return this.orchestratorClient !== null;
  }

  /**
   * E12-3: список фактически установленных фронт-частей из кэша
   * orchestrator'а. Без orchestrator'а (degraded) — пустой список:
   * расширения в этом режиме всё равно не устанавливаются.
   */
  /**
   * Фронты для меню стола. Оркестратор не ответил — последний полученный
   * список: стол строит меню из этого ответа, и пустой список убирал из меню
   * все приложения узла на время пика нагрузки (стенд 5, 04.12.2026: таймаут
   * 5 с — и «Стол заказов» пропал у председателя). Пусто — только когда
   * оркестратор ещё ни разу не ответил.
   */
  async listInstalledFrontends(): Promise<InstalledFrontendMeta[]> {
    return (await this.tryListInstalledFrontends()) ?? this.lastInstalledFrontends ?? [];
  }

  /** Последний ответ оркестратора о фронтах — запас на случай, когда он молчит. */
  private lastInstalledFrontends: InstalledFrontendMeta[] | null = null;

  /**
   * Установленные фронты либо `null`, если оркестратор не ответил (487-42):
   * витрина отличает «ничего не установлено» от «оркестратор молчит» — иначе
   * стол показывал установку, которой нет. Оркестратора на узле нет вовсе —
   * пустой список: приложения узлу не подключены.
   */
  async tryListInstalledFrontends(): Promise<InstalledFrontendMeta[] | null> {
    if (!this.orchestratorClient) return [];
    try {
      const res = await this.orchestratorClient.get<{ items: InstalledFrontendMeta[] }>(
        '/v1/internal/extensions/frontend',
      );
      this.lastInstalledFrontends = res.data.items ?? [];
      return this.lastInstalledFrontends;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`listInstalledFrontends failed: ${msg}`);
      return null;
    }
  }

  /**
   * Установленные приложения: фронты вместе с бэкендами (487-48). У приложения
   * без своего стола фронта нет — установленным его делает подграф в реестре
   * оркестратора. `null` — оркестратор не ответил. Старый оркестратор без
   * списка бэкендов — только фронты.
   */
  async tryListInstalledApps(): Promise<Array<{
    packageId: string;
    version: string | null;
    desk: boolean;
    schemaExcluded: string | null;
  }> | null> {
    const frontends = await this.tryListInstalledFrontends();
    if (frontends === null) return null;
    const versionOf = new Map<string, string | null>(frontends.map((f) => [f.packageId, f.version ?? null]));
    const withDesk = new Set(frontends.map((f) => f.packageId));
    const backends = await this.tryListInstalledBackends();
    // Причина исключения из схемы шлюза (03.12.2026): старый оркестратор её не отдаёт.
    const excludedOf = new Map<string, string>();
    for (const app of backends) {
      if (app.schemaExcluded) excludedOf.set(app.packageId, app.schemaExcluded);
      // Прежние записи реестра хранят слово `active` вместо номера — версии не знаем.
      const version = /^\d+\.\d+\.\d+/.test(app.version ?? '') ? app.version : null;
      if (!versionOf.has(app.packageId)) versionOf.set(app.packageId, version);
    }
    return [...versionOf].map(([packageId, version]) => ({
      packageId,
      version,
      desk: withDesk.has(packageId),
      schemaExcluded: excludedOf.get(packageId) ?? null,
    }));
  }

  /**
   * Бэкенды из реестра оркестратора. Пустой список — оркестратора нет или он
   * не ответил: установленные тогда считаются по фронтам.
   */
  private async tryListInstalledBackends(): Promise<Array<{ packageId: string; version: string; schemaExcluded?: string }>> {
    if (!this.orchestratorClient) return [];
    try {
      const res = await this.orchestratorClient.get<{
        items: Array<{ packageId: string; version: string; schemaExcluded?: string }>;
      }>('/v1/internal/extensions/installed');
      return res.data.items ?? [];
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`listInstalledApps: список бэкендов оркестратора недоступен (${msg}) — установленные считаются по фронтам`);
      return [];
    }
  }

  /**
   * Ход установки на узле (04.12.2026): какие версии оркестратор устанавливает
   * сейчас и на каком шаге, чем кончилась последняя неудачная попытка.
   * Оркестратор не ответил или старый, без хода установки, — пусто: страница
   * показывает версии без хода, как прежде.
   */
  async tryListInstallProgress(): Promise<OrchestratorInstallProgress> {
    const none: OrchestratorInstallProgress = { installing: [], failures: [] };
    if (!this.orchestratorClient) return none;
    try {
      const res = await this.orchestratorClient.get<Partial<OrchestratorInstallProgress>>('/v1/internal/extensions/progress');
      return { installing: res.data.installing ?? [], failures: res.data.failures ?? [] };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.debug(`ход установки оркестратора не получен: ${msg}`);
      return none;
    }
  }

  /**
   * Сверить версию пакета с каталогом сейчас и установить новую (кнопка
   * «Обновить», 04.12.2026). В отличие от {@link recheckApp} отказ
   * оркестратора доходит до председателя: он нажал кнопку и ждёт ответа.
   */
  async requestUpdate(packageId: string): Promise<boolean> {
    if (!this.orchestratorClient) return false;
    await this.orchestratorClient.post(`/v1/internal/extensions/recheck/${orchestratorPackagePath(packageId)}`);
    return true;
  }

  /**
   * Файл сборки фронта приложения из кэша оркестратора (487-39): рамка стола
   * грузит его по адресу версии. `null` — оркестратора нет, пакета, версии
   * или файла нет.
   */
  async fetchFrontendFile(
    scope: string,
    name: string,
    version: string,
    file: string,
  ): Promise<{ content: Buffer; contentType: string } | null> {
    if (!this.orchestratorClient) return null;
    try {
      const res = await this.orchestratorClient.get<ArrayBuffer>(
        `/v1/internal/extensions/frontend/${encodeURIComponent(scope)}/${encodeURIComponent(name)}/files/${encodeURIComponent(version)}/${file
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`,
        { responseType: 'arraybuffer' },
      );
      const contentType = (res.headers as Record<string, unknown>)['content-type'];
      return {
        content: Buffer.from(res.data),
        contentType: typeof contentType === 'string' ? contentType : 'application/octet-stream',
      };
    } catch (err) {
      const status = (err as AxiosError).response?.status;
      if (status !== 404) this.logger.warn(`файл фронта @${scope}/${name}@${version}/${file} не получен: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Права ядра, которые просит действующая версия пакета: оркестратор читает
   * их из манифеста версии — тем же путём, каким возьмёт их при установке.
   * `null` — оркестратор недоступен либо версии с бэкендом у пакета нет.
   */
  async fetchAppRights(packageId: string): Promise<AppRequestedRights | null> {
    if (!this.orchestratorClient) return null;
    try {
      const res = await this.orchestratorClient.get<{ version?: string | null; ports?: string[]; chain_actions?: string[] }>(
        `/v1/internal/extensions/rights/${orchestratorPackagePath(packageId)}`,
      );
      return {
        version: res.data.version ?? null,
        ports: res.data.ports ?? [],
        chainActions: res.data.chain_actions ?? [],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`fetchAppRights ${packageId} failed: ${msg}`);
      return null;
    }
  }

  /**
   * Права действующей версии пакета из каталога — без подписки (487-37).
   * Экран подписки показывает их председателю до оформления: оркестратор
   * узнаёт манифест только после подписки. `null` — каталог не ответил.
   */
  async fetchCatalogRights(packageId: string): Promise<AppRequestedRights | null> {
    if (!this.authClient) return null;
    try {
      const res = await this.authClient.get<{ version?: string | null; ports?: string[]; chain_actions?: string[] }>(
        `/v1/package-rights/${orchestratorPackagePath(packageId)}`,
      );
      return {
        version: res.data.version ?? null,
        ports: res.data.ports ?? [],
        chainActions: res.data.chain_actions ?? [],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`fetchCatalogRights ${packageId} failed: ${msg}`);
      return null;
    }
  }

  /**
   * О пакете (487-42): название, описание, страница приложения (CATALOG.md),
   * шаги после установки (INSTALL.md) и издатель действующей версии. Токен
   * кооператива, подписка не требуется. Каталог недоступен — null.
   */
  async fetchPackageAbout(packageId: string): Promise<CatalogPackageAbout | null> {
    if (!this.authClient) return null;
    try {
      const res = await this.authClient.get<PackageAboutWire>(`/v1/package-about/${orchestratorPackagePath(packageId)}`);
      return aboutOfWire(packageId, res.data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`fetchPackageAbout ${packageId} failed: ${msg}`);
      return null;
    }
  }

  /**
   * Передать каталогу сокращённое наименование кооператива-издателя
   * (487-42): карточки его приложений показывают издателя этим
   * наименованием. Каталог принимает его только у кооператива из списка
   * издателей; отказ и недоступность каталога — false, без исключения.
   */
  async setPublisherDisplayName(displayName: string): Promise<boolean> {
    if (!this.authClient) return false;
    try {
      await this.authClient.put('/v1/developer/publisher-profile', { display_name: displayName });
      return true;
    } catch (err) {
      const status = (err as AxiosError).response?.status;
      if (status !== 403) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(`setPublisherDisplayName failed: ${msg}`);
      }
      return false;
    }
  }

  /**
   * Попросить оркестратор повторить установку пакета ближайшим опросом:
   * председатель дал согласие, ждать планового опроса выпусков незачем.
   * Отказ не роняет согласие — оркестратор дойдёт до пакета плановым опросом.
   */
  /**
   * Выключить или включить приложение на узле (487-42, слово владельца
   * 01.12.2026): оркестратор останавливает контейнер сразу либо запускает его
   * снова. Отказ оркестратора — исключение: стол не должен показывать
   * «Выключено» у работающего приложения. Оркестратора на узле нет —
   * переключать нечего.
   */
  async setAppRunning(packageId: string, running: boolean): Promise<void> {
    if (!this.orchestratorClient) return;
    const action = running ? 'start' : 'stop';
    await this.orchestratorClient.post(`/v1/internal/extensions/${action}/${orchestratorPackagePath(packageId)}`, undefined, {
      timeout: 30_000,
    });
  }

  /**
   * Вызвать порт приложения каталога через посредника оркестратора
   * (01.12.2026): ядро — такой же вызывающий, как приложение, по секрету узла.
   *
   * `target` — адресный вызов у названного пакета: служебный порт настроек
   * `app-settings` дают многие приложения (487-48).
   *
   * `timeoutMs` — предел ожидания ответа для долгого вызова (проход «Робота
   * совета» подписывает две транзакции, 487-49); по умолчанию 5 с клиента.
   * Посредник сам ждёт поставщика не дольше 30 с.
   *
   * @throws AppPortNotConnectedError — поставщика нет, он выключен, или на
   *   узле нет оркестратора; это не сбой, а отсутствие связи.
   * @throws Error — поставщик отказал или не ответил.
   */
  async callAppPort<T = unknown>(port: string, method: string, args: unknown[], target?: string, timeoutMs?: number): Promise<T> {
    if (!this.orchestratorClient) throw new AppPortNotConnectedError(port);
    try {
      const res = await this.orchestratorClient.post<{ result?: T }>(`/v1/internal/app-ports/${port}/${method}`, { args }, {
        ...(target ? { headers: { 'x-app-target': target } } : {}),
        ...(timeoutMs ? { timeout: timeoutMs } : {}),
      });
      return (res.data?.result ?? null) as T;
    } catch (err) {
      throw toAppPortCallError(port, err);
    }
  }

  /**
   * Публичный запрос к приложению (02.12.2026, 487-42): вебхук внешней
   * службы или лента календаря. Оркестратор сверяет путь с манифестом и
   * передаёт запрос контейнеру; ответ приложения возвращается как есть.
   * Оркестратора нет либо он не ответил — 502.
   */
  async forwardAppPublic(packageId: string, path: string, request: AppPublicRequest): Promise<AppPublicResponse> {
    if (!this.orchestratorClient) return { status: 404, headers: {}, body: Buffer.from('') };
    try {
      const res = await this.orchestratorClient.request<ArrayBuffer>({
        method: request.method,
        url: `/v1/internal/app-public/${orchestratorPackagePath(packageId)}/${path}${request.search}`,
        data: request.body,
        headers: {
          ...request.headers,
          ...(request.forwardedFor ? { 'x-forwarded-for': request.forwardedFor } : {}),
        },
        responseType: 'arraybuffer',
        // Оркестратор ждёт приложение до 30 с; ответ ядра — после него.
        timeout: 35_000,
        validateStatus: () => true,
        // Переадресацию приложения получает браузер: вход с картой кооператора
        // отвечает 302 (487-41). Клиент ядра сам по ней не переходит.
        maxRedirects: 0,
        // Тело передаётся байт в байт: подпись вебхука считается по нему.
        transformRequest: [(data: unknown) => data],
      });
      const headers: Record<string, string> = {};
      for (const name of APP_PUBLIC_RESPONSE_HEADERS) {
        const value = res.headers[name];
        if (typeof value === 'string') headers[name] = value;
      }
      return { status: res.status, headers, body: Buffer.from(res.data) };
    } catch (err) {
      this.logger.warn(`публичный запрос ${packageId}/${path} не передан: ${err instanceof Error ? err.message : String(err)}`);
      return { status: 502, headers: {}, body: Buffer.from('') };
    }
  }

  /**
   * Режим разработки (`app-kit dev`): запустить бэкенд и dev-сервер фронта
   * приложения из исходников разработчика. Первая сборка из исходников идёт
   * минутами — ответа оркестратор ждёт дольше обычного.
   *
   * @throws Error — оркестратора нет либо он отказал (текст отказа — разработчику).
   */
  async startDevApp(packageId: string, body: unknown): Promise<unknown> {
    // i18n-ignore: отказ режима разработки для разработчика в терминале app-kit и журнале запуска узла, пайщику не показывается
    if (!this.orchestratorClient) throw new Error('ORCHESTRATOR_URL не задан: режим разработки запускает приложение через оркестратор');
    try {
      const res = await this.orchestratorClient.post(`/v1/internal/extensions/dev/${orchestratorPackagePath(packageId)}`, body, { timeout: DEV_REQUEST_TIMEOUT_MS });
      return res.data;
    } catch (err) {
      throw new Error(orchestratorRefusal(err));
    }
  }

  /** Режим разработки: дождаться перезапуска бэкенда и пересобрать схему шлюза. */
  async reloadDevApp(packageId: string): Promise<unknown> {
    // i18n-ignore: отказ режима разработки для разработчика в терминале app-kit и журнале запуска узла, пайщику не показывается
    if (!this.orchestratorClient) throw new Error('ORCHESTRATOR_URL не задан');
    try {
      const res = await this.orchestratorClient.post(`/v1/internal/extensions/dev/${orchestratorPackagePath(packageId)}/reload`, undefined, { timeout: DEV_REQUEST_TIMEOUT_MS });
      return res.data;
    } catch (err) {
      throw new Error(orchestratorRefusal(err));
    }
  }

  /** Режим разработки выключен: оркестратор снимает контейнеры из исходников. */
  async stopDevApp(packageId: string): Promise<void> {
    if (!this.orchestratorClient) return;
    try {
      await this.orchestratorClient.delete(`/v1/internal/extensions/dev/${orchestratorPackagePath(packageId)}`);
    } catch (err) {
      this.logger.warn(`режим разработки ${packageId} не выключен в оркестраторе: ${orchestratorRefusal(err)}`);
    }
  }

  /**
   * Файл фронта с dev-сервера Vite через оркестратор: ядро в сеть приложений
   * не входит. `null` — оркестратора нет либо он не ответил.
   */
  async fetchDevFrontendFile(
    packageId: string,
    pathAndQuery: string,
    accept: string | undefined,
    ifNoneMatch?: string,
  ): Promise<DevFrontendFile | null> {
    if (!this.orchestratorClient) return null;
    const headers: Record<string, string> = {};
    if (accept) headers.accept = accept;
    if (ifNoneMatch) headers['if-none-match'] = ifNoneMatch;
    try {
      const res = await this.orchestratorClient.get<ArrayBuffer>(
        `/v1/internal/extensions/dev/${orchestratorPackagePath(packageId)}/frontend/${pathAndQuery}`,
        { responseType: 'arraybuffer', timeout: DEV_REQUEST_TIMEOUT_MS, headers, validateStatus: () => true },
      );
      const head = res.headers as Record<string, unknown>;
      const text = (key: string): string | undefined => (typeof head[key] === 'string' && head[key] !== '' ? (head[key] as string) : undefined);
      return {
        status: res.status,
        content: Buffer.from(res.data),
        contentType: text('content-type') ?? 'application/octet-stream',
        cacheControl: text('cache-control'),
        etag: text('etag'),
      };
    } catch (err) {
      this.logger.warn(`файл фронта ${packageId} из исходников не получен: ${(err as Error).message}`);
      return null;
    }
  }

  /** Адрес оркестратора и секрет узла — для вебсокета горячей замены модулей. */
  orchestratorEndpoint(): { url: URL; serverSecret: string | undefined } | null {
    if (!this.settings.orchestratorUrl) return null;
    return { url: new URL(this.settings.orchestratorUrl), serverSecret: this.settings.serverSecret };
  }

  async recheckApp(packageId: string): Promise<void> {
    if (!this.orchestratorClient) return;
    try {
      await this.orchestratorClient.post(`/v1/internal/extensions/recheck/${orchestratorPackagePath(packageId)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`recheckApp ${packageId} failed: ${msg}`);
    }
  }

  /**
   * E12-3: install.js установленного пакета из кэша orchestrator'а
   * вместе с заголовками целостности (sha256 + версия) — desktop сверяет
   * sha256 перед eval. `null` — фронт не установлен / orchestrator
   * недоступен; вызывающий контроллер решает, падать в 404 или в
   * fallback на прямой catalog-operator путь (degraded dev-стенд).
   */
  async fetchInstalledInstallScript(
    scope: string,
    name: string,
  ): Promise<InstalledInstallScript | null> {
    if (!this.orchestratorClient) return null;
    try {
      const res = await this.orchestratorClient.get<string>(
        `/v1/internal/extensions/frontend/${encodeURIComponent(scope)}/${encodeURIComponent(name)}/install.js`,
        { responseType: 'text', transformResponse: (data) => data as string },
      );
      const headers = res.headers as Record<string, unknown>;
      return {
        code: typeof res.data === 'string' ? res.data : String(res.data),
        sha256:
          typeof headers['x-install-script-sha256'] === 'string'
            ? (headers['x-install-script-sha256'] as string)
            : null,
        version:
          typeof headers['x-package-version'] === 'string'
            ? (headers['x-package-version'] as string)
            : null,
      };
    } catch (err) {
      const status = (err as AxiosError).response?.status;
      if (status !== 404) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(`fetchInstalledInstallScript ${scope}/${name} failed: ${msg}`);
      }
      return null;
    }
  }

  /**
   * Допуск кооператива к столу разработчика (белый список издателей каталога,
   * решение владельца 29.11.2026). Ответ помнится на `DEVELOPER_ACCESS_TTL_MS`:
   * права столов проверяются на каждом запросе. Каталог не ответил — прежний
   * ответ (вначале «допуска нет») держится до повтора через 10 секунд.
   */
  async developerAccess(): Promise<boolean> {
    if (!this.authClient) return false;
    if (Date.now() - this.developerAccessAt < DEVELOPER_ACCESS_TTL_MS) return this.developerAllowed;
    this.developerAccessAt = Date.now();
    try {
      const res = await this.authClient.get<{ allowed?: boolean }>('/v1/developer/access');
      this.developerAllowed = res.data.allowed === true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`developerAccess failed: ${msg}`);
      // Отказ связи не держит прежний ответ весь срок: повтор через 10 секунд.
      this.developerAccessAt = Date.now() - DEVELOPER_ACCESS_TTL_MS + DEVELOPER_ACCESS_RETRY_MS;
    }
    return this.developerAllowed;
  }

  private developerAllowed = false;
  private developerAccessAt = 0;

  /**
   * У узла есть ключ оператора каталога. Ключ держит только узел оператора:
   * он ведёт модерацию и видит полный перечень пакетов. Узлу кооператива ключ
   * не положен — перечень приложений он строит по предложениям провайдера.
   */
  get hasOperatorAccess(): boolean {
    return this.client !== null;
  }

  /**
   * Адрес каталога для компьютера издателя: стол подставляет его в команды
   * набора издателя (487-37). Адрес узла бывает внутренним (имя контейнера),
   * поэтому публичный задаётся отдельно; без него годится адрес узла по https.
   */
  get publicCatalogUrl(): string | null {
    const { publicUrl, authUrl } = this.settings;
    if (publicUrl) return publicUrl.replace(/\/+$/, '');
    return authUrl && authUrl.startsWith('https://') ? authUrl.replace(/\/+$/, '') : null;
  }

  async listPublicPackages(page = 1, pageSize = 50): Promise<AppsCatalogPackage[]> {
    if (!this.client) return [];
    try {
      const res = await this.client.get<PublicPackageWireFormat[]>(
        '/v1/public/packages',
        { params: { page, page_size: pageSize } },
      );
      return res.data.map((p) => ({
        packageId: p.package_id,
        publisher: p.owner_username,
        compatibleSubnets: p.compatible_subnets,
        lastActiveVersion: p.last_active_version,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`apps-catalog list failed: ${msg}`);
      return [];
    }
  }

  /**
   * Story 9.4.b: получить install.js пакета remote-расширения.
   *
   * Возвращает plain CJS-текст из catalog-operator endpoint'а
   * `GET /v1/public/packages/:scope/:name/install.js`. На degraded mode
   * (без env-config'а apps-catalog'а) либо если catalog-operator отвечает 404
   * — возвращает `null`, чтобы desktop'у было ясно «нет такого пакета /
   * каталог недоступен» вместо ошибки 500 в браузере.
   *
   * @param scope владелец пакета (`voskhod` из `@voskhod/demo-app`).
   * @param name  short-name пакета (`demo-app`).
   */
  /**
   * Story 9.3.b-pub: первичная регистрация пакета в каталоге.
   *
   * Прокидывает входной DTO на catalog-operator `POST /v1/admin/package`. catalog-operator
   * сам записывает пакет в базу каталога от имени chairman'а
   * кооператива-оператора каталога (voskhod на dev) — поэтому здесь не
   * требуется session-key пайщика.
   *
   * Discriminated outcome (vs. throw):
   *  - `applied` — HTTP 200, пакет записан;
   *  - `conflict` — HTTP 409 (пакет уже зарегистрирован или дубликат
   *    `request_id`); resolver мапит на `status: 'conflict'`;
   *  - `failed` — любое прочее (network, 400, 401, degraded-mode без
   *    APPS_CATALOG_OPERATOR_API_KEY); resolver мапит на `status: 'failed'`.
   *
   * Degraded mode (нет client'а) — возвращает `failed` с явным сообщением:
   * mutation в degraded-стенде не делает silent no-op, чтобы UI не
   * вводился в заблуждение «пакет опубликован».
   */
  async registerPackage(
    input: RegisterPackageInput,
  ): Promise<RegisterPackageOutcome> {
    const requestId = input.requestId ?? uuidv4();
    if (!this.client) {
      const error = t('appsCatalogProxy.catalog.adminNotConfigured');
      this.logger.warn(
        `registerPackage refused (degraded mode): ${input.packageId}`,
      );
      return { status: 'failed', requestId, error };
    }
    try {
      await this.client.post('/v1/admin/package', {
        request_id: requestId,
        package_id: input.packageId,
        owner_username: input.ownerUsername,
        compatible_subnets: input.compatibleSubnets,
      });
      return { status: 'applied', requestId };
    } catch (err) {
      const { status, detail } = failureOf(err);
      if (status === 409) {
        this.logger.warn(
          `registerPackage conflict для ${input.packageId}: ${detail}`,
        );
        return { status: 'conflict', requestId, error: detail };
      }
      this.logger.error(
        `registerPackage failed для ${input.packageId}: ${detail}`,
      );
      return { status: 'failed', requestId, error: detail };
    }
  }

  /**
   * Story 9.3.b-rel: создание нового релиза пакета в базе каталога.
   *
   * Прокидывает manifest + версию на catalog-operator `POST /v1/admin/releases`.
   * catalog-operator сам валидирует manifest Zod-схемой и записывает выпуск.
   *
   * Discriminated outcome:
   *  - `applied` — HTTP 200, выпуск записан; в payload может быть
   *    `transaction_id` (если адаптер не stub'овый);
   *  - `invalidManifest` — HTTP 422 INVALID_MANIFEST (manifest не прошёл
   *    Zod-валидацию на стороне catalog-operator); `error` содержит детали
   *    валидации в стабильном формате;
   *  - `failed` — прочие ошибки (network, 401, 503, degraded-mode).
   */
  async createRelease(input: CreateReleaseInput): Promise<CreateReleaseOutcome> {
    const requestId = input.requestId ?? uuidv4();
    if (!this.authClient) {
      const error = t('appsCatalogProxy.catalog.authNotConfigured');
      this.logger.warn(
        `createRelease refused (degraded mode): ${input.packageId}@${input.version}`,
      );
      return { status: 'failed', requestId, error };
    }
    try {
      const res = await this.authClient.post<{
        ok: boolean;
        outcome: 'queued' | 'activated';
        moderation_id: string;
      }>('/v1/releases', {
        request_id: requestId,
        package_id: input.packageId,
        version: input.version,
        ...(input.brief ? { brief: input.brief } : {}),
      });
      return {
        status: res.data.outcome === 'activated' ? 'applied' : 'queued',
        requestId,
        moderationId: res.data.moderation_id,
      };
    } catch (err) {
      const { status, detail } = failureOf(err);
      if (status === 404) {
        return { status: 'notPublished', requestId, error: detail };
      }
      if (status === 409) {
        return { status: 'conflict', requestId, error: detail };
      }
      if (status === 422) {
        this.logger.warn(
          `createRelease invalidManifest для ${input.packageId}@${input.version}: ${detail}`,
        );
        return { status: 'invalidManifest', requestId, error: detail };
      }
      this.logger.error(
        `createRelease failed для ${input.packageId}@${input.version}: ${detail}`,
      );
      return { status: 'failed', requestId, error: detail };
    }
  }

  /**
   * 487-27: список publisher-токенов кооператива (catalog-delivery
   * `GET /v1/publisher-tokens`, tenant-JWT). Degraded → пустой список.
   */
  async listPublisherTokens(
    filter: { username?: string; packageId?: string } = {},
  ): Promise<PublisherTokenWire[]> {
    if (!this.authClient) return [];
    const res = await this.authClient.get<{ items: PublisherTokenWire[] }>(
      '/v1/publisher-tokens',
      {
        params: {
          ...(filter.username ? { username: filter.username } : {}),
          ...(filter.packageId ? { package_id: filter.packageId } : {}),
        },
      },
    );
    return res.data.items;
  }

  /**
   * 487-37: пайщик назначен издателем пакета — каталог добавляет пакет во все
   * его действующие ключи «на все пакеты». Возвращает число пополненных ключей.
   */
  async grantPublisherPackage(username: string, packageId: string): Promise<number> {
    if (!this.authClient) return 0;
    const res = await this.authClient.post<{ ok: boolean; granted: number }>(
      '/v1/publisher-tokens/grant-package',
      { username, package_id: packageId },
    );
    return res.data.granted;
  }

  /**
   * Снятие издателя: каталог убирает пакет из ключей пайщика, ключ без
   * пакетов (не «на все») отзывается.
   */
  async revokePublisherAccess(username: string, packageId: string): Promise<number> {
    if (!this.authClient) return 0;
    const res = await this.authClient.post<{ ok: boolean; revoked: number }>(
      '/v1/publisher-tokens/revoke-all',
      { username, package_id: packageId },
    );
    return res.data.revoked;
  }

  /**
   * 487-27: выдать publisher-токен пайщику. Plaintext возвращается
   * один раз — UI обязан показать его сразу.
   */
  async createPublisherToken(
    input: CreatePublisherTokenInput,
  ): Promise<CreatePublisherTokenOutcome> {
    if (!this.authClient) {
      return { status: 'failed', error: t('appsCatalogProxy.catalog.authNotConfigured') };
    }
    try {
      const res = await this.authClient.post<PublisherTokenWire & { token: string }>(
        '/v1/publisher-tokens',
        {
          username: input.username,
          package_ids: input.packageIds,
          all_packages: input.allPackages,
          label: input.label,
          created_by: input.createdBy,
          ...(input.expiresInDays ? { expires_in_days: input.expiresInDays } : {}),
        },
      );
      const { token, ...record } = res.data;
      return { status: 'created', token, record };
    } catch (err) {
      const { detail } = failureOf(err);
      this.logger.error(`createPublisherToken failed для ${input.username}: ${detail}`);
      return { status: 'failed', error: detail };
    }
  }

  /** 487-27: отозвать publisher-токен. `false` — не найден / уже отозван. */
  async revokePublisherToken(id: string): Promise<boolean> {
    if (!this.authClient) return false;
    try {
      await this.authClient.delete(`/v1/publisher-tokens/${encodeURIComponent(id)}`);
      return true;
    } catch (err) {
      if ((err as AxiosError).response?.status === 404) return false;
      throw err;
    }
  }

  /**
   * 487-31: пакеты своего кооператива с ценами (catalog-delivery
   * `GET /v1/developer/pricing`, токен кооператива). Без адреса каталога —
   * пустой список.
   */
  async listDeveloperPricing(extraPackageIds: string[] = []): Promise<DeveloperPricingRow[]> {
    if (!this.authClient) return [];
    // `extra` — пакеты, зарегистрированные на узле до первого выпуска: их цену
    // назначают при регистрации (487-37), каталогу без выпуска они неизвестны.
    const params = extraPackageIds.length > 0 ? { extra: extraPackageIds.join(',') } : undefined;
    const res = await this.authClient.get<{ items: DeveloperPricingWire[] }>('/v1/developer/pricing', { params });
    return res.data.items.map(toDeveloperPricingRow);
  }

  /**
   * 487-31: издатель назначает цену своему пакету (catalog-delivery
   * `PUT /v1/developer/pricing/:scope/:name`). Отказ каталога — исход с кодом
   * каталога: резолвер переводит его в ошибку с понятным текстом.
   */
  async setDeveloperPricing(input: {
    packageId: string;
    rubPerMonth: number;
    trialDays: number;
  }): Promise<SetDeveloperPricingOutcome> {
    if (!this.authClient) return { status: 'failed', code: undefined };
    const [scope, name] = input.packageId.replace(/^@/, '').split('/');
    try {
      const res = await this.authClient.put<DeveloperPricingWire>(
        `/v1/developer/pricing/${encodeURIComponent(scope)}/${encodeURIComponent(name)}`,
        { monthly_rub: input.rubPerMonth, trial_days: input.trialDays },
      );
      return { status: 'applied', pricing: toDeveloperPricingRow(res.data) };
    } catch (err) {
      const { detail } = failureOf(err);
      this.logger.warn(`setDeveloperPricing ${input.packageId} отклонён каталогом: ${detail}`);
      return { status: 'failed', code: catalogErrorCode(err) };
    }
  }

  /**
   * Story 9.9: список заявок на модерацию по статусу.
   *
   * Дёргает catalog-operator `GET /v1/admin/moderation?status=...&limit=...`.
   * Используется столом восхода (chairman voskhod) для просмотра pending
   * заявок и принятия решения (approve/reject).
   *
   * Degraded mode (нет catalog-operator client'а) → пустой массив, чтобы UI
   * нормально показал «pending пусто» вместо ошибки.
   */
  async listSubmittedModerations(
    status: ModerationStatus = 'SUBMITTED',
    limit?: number,
  ): Promise<ModerationRequestRow[]> {
    if (!this.client) return [];
    try {
      const params: Record<string, string | number> = { status };
      if (limit !== undefined) params.limit = limit;
      const res = await this.client.get<{
        items: ModerationRequestWireFormat[];
      }>('/v1/admin/moderation', { params });
      return res.data.items.map((r) => ({
        id: r.id,
        packageId: r.package_id,
        version: r.version,
        scope: r.scope,
        brief: r.brief,
        releaseType: r.release_type,
        status: r.status,
        submittedBy: r.submitted_by,
        submittedAt: r.submitted_at,
        updatedAt: r.updated_at,
        requiresOverride: r.requires_override,
        rubPerMonth: r.monthly_rub ?? null,
        trialDays: r.trial_days ?? 0,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`listSubmittedModerations failed: ${msg}`);
      return [];
    }
  }

  /**
   * Story 9.9: chairman восхода одобряет заявку на модерацию.
   *
   * Дёргает catalog-operator `POST /v1/admin/moderation/:id/approve`. catalog-operator
   * атомарно переводит moderation в APPROVED, активирует release и
   * выкладывает outbox-event `release.activated` (он же триггер для
   * записи выпуска в базе каталога и установки оркестратором).
   *
   * Discriminated outcome:
   *  - `applied` — HTTP 200, release ACTIVE, package_id/version в payload;
   *  - `pendingChain` — HTTP 423 APPROVED_PENDING_CHAIN: moderation
   *    одобрена, но запись выпуска не удалась;
   *  - `conflict` — HTTP 409: заявка не в SUBMITTED (уже approved /
   *    withdrawn);
   *  - `requiresOverride` — HTTP 403: scan_report критичен, нужен
   *    явный `override: true`;
   *  - `failed` — прочие ошибки.
   */
  async approveModeration(
    input: ApproveModerationInput,
  ): Promise<ApproveModerationOutcome> {
    const requestId = input.requestId ?? uuidv4();
    if (!this.client) {
      const error = t('appsCatalogProxy.catalog.adminNotConfigured');
      this.logger.warn(
        `approveModeration refused (degraded mode): ${input.moderationId}`,
      );
      return { status: 'failed', requestId, error };
    }
    try {
      const res = await this.client.post<{
        ok: boolean;
        package_id: string;
        version: string;
        request_id: string;
      }>(`/v1/admin/moderation/${encodeURIComponent(input.moderationId)}/approve`, {
        request_id: requestId,
        scope: input.scope,
        ...(input.override !== undefined ? { override: input.override } : {}),
      });
      return {
        status: 'applied',
        requestId: res.data.request_id ?? requestId,
        packageId: res.data.package_id,
        version: res.data.version,
      };
    } catch (err) {
      const httpStatus = (err as AxiosError).response?.status;
      const { detail } = failureOf(err);
      if (httpStatus === 423) {
        this.logger.warn(
          `approveModeration pendingChain ${input.moderationId}: ${detail}`,
        );
        return { status: 'pendingChain', requestId, error: detail };
      }
      if (httpStatus === 409) {
        this.logger.warn(
          `approveModeration conflict ${input.moderationId}: ${detail}`,
        );
        // Каталог не активирует выпуск без цены: модератор получает причину
        // словами, а не тело ответа каталога.
        const error = catalogErrorCode(err) === CatalogRefusalCode.PRICING_NOT_SET ? t('appsCatalogProxy.catalog.priceNotSet') : detail;
        return { status: 'conflict', requestId, error };
      }
      if (httpStatus === 403) {
        this.logger.warn(
          `approveModeration requiresOverride ${input.moderationId}: ${detail}`,
        );
        return { status: 'requiresOverride', requestId, error: detail };
      }
      this.logger.error(
        `approveModeration failed ${input.moderationId}: ${detail}`,
      );
      return { status: 'failed', requestId, error: detail };
    }
  }

  /**
   * Story 9.9: chairman восхода отклоняет заявку на модерацию.
   *
   * Дёргает catalog-operator `POST /v1/admin/moderation/:id/reject` с `reason`.
   * catalog-operator переводит moderation в REJECTED (compare-and-set из
   * SUBMITTED) и пишет аудит-запись.
   *
   * Discriminated outcome:
   *  - `applied` — HTTP 200, заявка REJECTED;
   *  - `conflict` — HTTP 409: заявка уже не в SUBMITTED;
   *  - `failed` — прочие ошибки.
   */
  async rejectModeration(
    input: RejectModerationInput,
  ): Promise<RejectModerationOutcome> {
    const requestId = input.requestId ?? uuidv4();
    if (!this.client) {
      const error = t('appsCatalogProxy.catalog.adminNotConfigured');
      this.logger.warn(
        `rejectModeration refused (degraded mode): ${input.moderationId}`,
      );
      return { status: 'failed', requestId, error };
    }
    try {
      await this.client.post(
        `/v1/admin/moderation/${encodeURIComponent(input.moderationId)}/reject`,
        {
          request_id: requestId,
          reason: input.reason,
        },
      );
      return { status: 'applied', requestId };
    } catch (err) {
      const httpStatus = (err as AxiosError).response?.status;
      const { detail } = failureOf(err);
      if (httpStatus === 409) {
        this.logger.warn(
          `rejectModeration conflict ${input.moderationId}: ${detail}`,
        );
        return { status: 'conflict', requestId, error: detail };
      }
      this.logger.error(
        `rejectModeration failed ${input.moderationId}: ${detail}`,
      );
      return { status: 'failed', requestId, error: detail };
    }
  }

  /**
   * Вернуть валидный tenant JWT кооператива, выпустив новый при
   * необходимости: `POST /v1/auth/challenge` → подпись challenge-строки
   * ключом входа в каталог → `POST /v1/auth/verify`. Ключ выпускает и
   * публикует ядро (`<coop>@catalog`, CatalogKeyService), хранится он в
   * хранилище узла; каталог сверяет подпись с ключом этого разрешения в цепи
   * подсети кооператива. Транзакцию этим ключом не подписать.
   * Токен кэшируется до `exp` с минутным запасом — при штатной работе
   * выпуск происходит раз в ~29 минут, а не на каждый запрос.
   *
   * Запросы идут чистым axios, не через `authClient`, — иначе
   * interceptor зациклится на самом себе.
   */
  private async ensureTenantJwt(minValidityMs = 60_000): Promise<string> {
    if (this.tenantJwt && Date.now() + minValidityMs < this.tenantJwtExpMs) {
      return this.tenantJwt;
    }
    const signingKey = await this.vault.getWif(platformSettings().coopname, InnerKeyPermission.CATALOG);
    if (!signingKey) {
      throw new Error(t('appsCatalogProxy.catalog.noCooperativeKey'));
    }
    const base = this.settings.authUrl;
    const challengeRes = await axios.post<{ challenge_string?: string }>(
      `${base}/v1/auth/challenge`,
      { coopname: platformSettings().coopname },
      { timeout: 5000 },
    );
    const challenge = challengeRes.data?.challenge_string;
    if (typeof challenge !== 'string' || challenge.length === 0) {
      throw new Error(t('appsCatalogProxy.catalog.emptyChallenge'));
    }
    const signature = PrivateKey.from(signingKey).signMessage(Buffer.from(challenge)).toString();
    const verifyRes = await axios.post<{ token?: string }>(
      `${base}/v1/auth/verify`,
      { coopname: platformSettings().coopname, challenge_string: challenge, signature },
      { timeout: 5000 },
    );
    const token = verifyRes.data?.token;
    if (typeof token !== 'string' || token.length === 0) {
      throw new Error(t('appsCatalogProxy.catalog.emptyToken'));
    }
    this.tenantJwt = token;
    this.tenantJwtExpMs = decodeJwtExpMs(token) ?? Date.now() + 5 * 60_000;
    this.logger.log(
      `tenant JWT обновлён (exp ${new Date(this.tenantJwtExpMs).toISOString()})`,
    );
    return token;
  }



  async fetchInstallScript(scope: string, name: string): Promise<string | null> {
    if (!this.client) return null;
    try {
      const res = await this.client.get<string>(
        `/v1/public/packages/${encodeURIComponent(scope)}/${encodeURIComponent(name)}/install.js`,
        { responseType: 'text', transformResponse: (data) => data as string },
      );
      return typeof res.data === 'string' ? res.data : String(res.data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `apps-catalog install.js fetch failed for ${scope}/${name}: ${msg}`,
      );
      return null;
    }
  }
}

/** Порт приложения не подключён: поставщика на узле нет или он выключен. */
export class AppPortNotConnectedError extends Error {
  constructor(readonly port: string) {
    // i18n-ignore: служебная ошибка для журнала узла, пайщику анкета отвечает пустым ответом
    super(`порт приложений ${port} не подключён`);
    this.name = 'AppPortNotConnectedError';
  }
}

function appPortResponseData(err: unknown): { status?: number; data?: Record<string, unknown> } {
  const response = (err as { response?: { status?: number; data?: unknown } }).response;
  const data = response?.data && typeof response.data === 'object' ? (response.data as Record<string, unknown>) : undefined;
  return { status: response?.status, data };
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function toAppPortCallError(port: string, err: unknown): Error {
  const { status, data } = appPortResponseData(err);
  const remoteCode = optionalString(data?.code);
  // enum-literal: код отказа посредника портов оркестратора — внешний протокол узла
  if (remoteCode === 'APP_PORT_NOT_CONNECTED') return new AppPortNotConnectedError(port);
  const axiosCode = optionalString((err as { code?: unknown })?.code);
  const fallbackMessage = err instanceof Error ? err.message : String(err);
  return new AppPortCallError(optionalString(data?.message) ?? fallbackMessage, {
    code: remoteCode ?? axiosCode,
    status,
    params: data?.params && typeof data.params === 'object' ? (data.params as Record<string, unknown>) : undefined,
    retryable: typeof data?.retryable === 'boolean' ? data.retryable : undefined,
  });
}

/** Отказ вызова порта приложения с сохранением кода, HTTP-статуса и параметров поставщика. */
export class AppPortCallError extends Error {
  readonly code?: string;
  readonly status?: number;
  readonly params?: Record<string, unknown>;
  readonly retryable?: boolean;

  constructor(
    message: string,
    options?: {
      code?: string;
      status?: number;
      params?: Record<string, unknown>;
      retryable?: boolean;
    },
  ) {
    super(message);
    this.name = 'AppPortCallError';
    this.code = options?.code;
    this.status = options?.status;
    this.params = options?.params;
    this.retryable = options?.retryable;
  }
}
