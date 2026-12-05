/**
 * @fileoverview Сценарий установки subgraph-расширения (Story 10.4).
 *
 * Шаги pipeline'а:
 *  1. (опционально) issue OCI token у catalog-delivery и docker pull образа;
 *  2. (опционально) docker compose up сервиса в проекте orchestrator'а;
 *  3. healthcheck по URL — ждём пока subgraph внутри контейнера
 *     прогреется и начнёт отвечать 200;
 *  4. upsert записи в `subgraph_registry` (active=true, healthStatus='ok');
 *  5. Apollo Gateway за ≤10 сек подтянет новую запись polling'ом и
 *     добавит subgraph в supergraph — клиенты увидят его без рестарта.
 *
 * Discriminated outcome `applied | failed` — клиент должен switch'ить
 * на `status`. На любом failure делаем rollback (compose down + deactivate
 * в registry), чтобы не оставить «висящий» сервис, в который никто не
 * маршрутизируется.
 *
 * Сервис намеренно не знает про docker socket / OCI / HTTP напрямую —
 * это всё за портами {@link DockerRunnerPort}, {@link HealthProbePort},
 * {@link OciTokenClientPort}. Тесты гоняют сценарий через моки портов
 * без реального docker daemon'а.
 */
import { Inject, Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { standTimeEnv } from './stand-time-env';
import { SubgraphRegistryService } from '../gateway/subgraph-registry.service';
import {
  APP_DATABASE,
  APP_EVENTS,
  APP_GRANTS,
  AppDatabasePort,
  AppEventsPort,
  AppConsentRequiredError,
  AppGrantsPort,
  DOCKER_RUNNER,
  DockerRunnerPort,
  HEALTH_PROBE,
  HealthProbePort,
  OCI_TOKEN_CLIENT,
  OciTokenClientPort,
  eventTopicsOf,
} from './ports';
import { STOPPED_APPS, type StoppedAppsPort } from './stopped-apps.store';
import { APP_PORTS_STORE, type AppPortsStorePort } from '../app-ports/app-ports.store';
import { inboundToken, outboundToken, secretsKey } from '../app-ports/app-port-credentials';
import { InstallProgressService } from './install-progress';

export interface InstallExtensionInput {
  /** `@scope/name` пакета в каталоге. */
  packageId: string;
  /** Семантическая версия релиза. */
  version: string;
  /**
   * Внутренний URL subgraph'а внутри docker-сети
   * (например `http://chatcoop:3000/graphql`). Используется и для
   * healthcheck'а, и как `url` в registry.
   */
  url: string;
  /**
   * OCI-ссылка образа `registry.host/scope/name:version`. Если задана —
   * orchestrator делает docker pull. Если пусто — считается, что
   * контейнер уже поднят сторонним образом (например core-subgraph).
   */
  imageRef?: string;
  /**
   * Имя сервиса в docker-compose файле orchestrator'а. Если задано
   * вместе с `composeFile` — orchestrator делает `compose up -d <svc>`.
   */
  composeService?: string;
  /**
   * Путь к docker-compose файлу, описывающему extension-сервисы.
   * Опциональный — если расширения деплоятся другим механизмом
   * (k8s, swarm) — orchestrator только healthcheck'ает.
   */
  composeFile?: string;
  /**
   * Per-package JWT от catalog-delivery для docker pull. Нужен только
   * если задан `imageRef`.
   */
  cooperativeJwt?: string;
  /**
   * Имя кооператива — username для docker login (catalog-delivery ожидает
   * совпадение с `sub`-claim'ом JWT). Нужен только если задан `imageRef`.
   */
  coopname?: string;
  /**
   * URL healthcheck'а. Если не задан — выводится из `url`:
   * origin субграфа + `/_health` (канон @coopenomics/extension-sdk).
   */
  healthUrl?: string;
  /** Healthcheck timeout. По умолчанию 60 сек — Nest-приложение успевает прогреться. */
  healthcheckTimeoutMs?: number;
  /**
   * Имя контейнера для прямого `docker run` — альтернатива compose-пути,
   * когда extension-сервис не описан заранее в compose-файле (auto-install
   * watcher'ом). Требует `imageRef`.
   */
  containerName?: string;
  /** Docker-сеть контейнера расширения (DNS-видимость для gateway/coopback). */
  containerNetwork?: string;
  /** Env контейнера расширения (SUBGRAPH_PORT, COOPNAME). */
  containerEnv?: Record<string, string>;
  /**
   * Заявка приложения на порты ядра из манифеста пакета
   * (`coopenomics.ports`, `coopenomics.chainActions`) и объявления наследника
   * в реестрах ядра (`coopenomics.coreRegistries`, 487-46). По ней ядро выдаёт
   * токен приложения — он идёт в окружение контейнера.
   */
  corePorts?: { ports: string[]; chainActions: string[]; registries?: unknown };
  /**
   * Пакет запрашивает свою базу (`coopenomics.backend.database` в манифесте):
   * контейнер получает `DATABASE_URL` своей базы на PostgreSQL узла.
   */
  database?: boolean;
  /**
   * Порты приложений из манифеста (`coopenomics.provides`, `coopenomics.uses`):
   * какие порты приложение даёт другим и какими пользуется само.
   */
  appPorts?: { provides: string[]; uses: string[]; publicPaths?: string[] };
  /**
   * Режим разработки (`app-kit dev`, только при `APPS_DEV_MODE=true`):
   * контейнер запускается из исходников разработчика с наблюдением за
   * файлами. Имя, сеть и окружение — как у выпущенной версии.
   */
  dev?: AppDevSource;
}

/** Исходники приложения для режима разработки. */
export interface AppDevSource {
  /** Папка бэкенда приложения на машине узла: монтируется по тому же пути и служит рабочей папкой. */
  sourceDir: string;
  /** Команда запуска с наблюдением за файлами (`nest start --watch` или своя из package.json). */
  command: string[];
  /** Образ с Node.js — базовый образ бэкенда приложения. */
  image: string;
  /** Пользователь процесса — владелец папки исходников (`uid:gid`): файлы сборки остаются его. */
  user?: string;
}

/**
 * Папка исходников монтируется в контейнер по тому же пути, что на машине
 * узла: ссылки pnpm, сценарии `.bin` и карты исходников несут абсолютные пути
 * машины разработчика.
 */
export function devMount(sourceDir: string): { mounts: Array<{ source: string; target: string }>; workdir: string } {
  return { mounts: [{ source: sourceDir, target: sourceDir }], workdir: sourceDir };
}

/** Папка фронта и связки исходников пакетов mono: связка монтируется поверх папки фронта. */
export function devFrontendMounts(frontend: Pick<AppDevFrontend, 'sourceDir' | 'links'>): ReturnType<typeof devMount> {
  const base = devMount(frontend.sourceDir);
  return { ...base, mounts: [...base.mounts, ...(frontend.links ?? []).map((link) => ({ source: link.source, target: link.target }))] };
}

/** Команда dev-сервера Vite; при связке — конфиг режима связки (`app-kit dev --link`). */
export function devFrontendCommand(frontend: Pick<AppDevFrontend, 'base' | 'config'>): string[] {
  return [
    'node',
    'node_modules/vite/bin/vite.js',
    ...(frontend.config ? ['--config', frontend.config] : []),
    '--host',
    '0.0.0.0',
    '--port',
    String(DEV_FRONTEND_PORT),
    '--strictPort',
    '--base',
    frontend.base,
  ];
}

/**
 * Фронт приложения в режиме разработки: dev-сервер Vite в контейнере сети
 * приложений. Процесс на машине узла контейнерам недоступен (межсетевой экран
 * машины закрывает вход из сетей docker), поэтому сервер работает рядом с
 * бэкендом, а ядро получает его файлы через оркестратор.
 */
/** Исходники пакета mono поверх установленного пакета: папка машины узла → папка `src` пакета в node_modules фронта. */
export interface AppDevLink {
  source: string;
  target: string;
}

export interface AppDevFrontend {
  /** Папка фронта приложения на машине узла (с установленными зависимостями). */
  sourceDir: string;
  /** Образ с Node.js для dev-сервера. */
  image: string;
  /** Пользователь процесса — владелец папки исходников (`uid:gid`). */
  user?: string;
  /** Путь, по которому рамка открывает фронт: `<путь ядра>/v1/apps-frontend/<scope>/<name>/dev/`. */
  base: string;
  /**
   * Исходники пакетов mono поверх пакетов из npm (`app-kit dev --link`,
   * 04.12.2026): папка `src` чекаута mono монтируется на место `src`
   * установленного пакета. Правка ui-kit видна в рамке без выпуска пакета;
   * package.json и lock-файл приложения не меняются.
   */
  links?: AppDevLink[];
  /** Конфиг Vite режима связки — путь внутри папки фронта (`node_modules/.app-kit/…`). */
  config?: string;
}

/** Версия приложения из исходников: в ходе установки, реестре подграфов и адресе фронта. */
export const DEV_VERSION = 'dev';

/** Порт dev-сервера Vite внутри контейнера фронта. */
export const DEV_FRONTEND_PORT = 5173;

/** Метка контейнера фронта в режиме разработки, значение — пакет. */
export const DEV_FRONTEND_LABEL = 'coop.extension.dev-frontend';

/** Имя контейнера dev-сервера фронта: рядом с контейнером бэкенда. */
export function devFrontendContainerName(packageId: string): string {
  return `${extensionContainerName(packageId)}-front`;
}

/**
 * Окружение контейнера для портов приложений и секретов (01.12.2026). Без
 * секрета узла выводить нечего — приложение работает без портов приложений.
 *
 *  - `APP_PACKAGE_ID` — имя пакета, приложение называет себя посреднику;
 *  - `APP_PORTS_URL` — вход посредника (тот же core-ports, путь `/v1/app-ports`);
 *  - `APP_PORTS_TOKEN` — исходящий токен, `APP_PORTS_INBOUND_TOKEN` — входящий;
 *  - `APP_SECRETS_KEY` — ключ шифрования секретных настроек приложения.
 */
export function appPortsEnv(packageId: string, portsUrl?: string): Record<string, string> {
  const secret = process.env.SERVER_SECRET;
  if (!secret) return {};
  const env: Record<string, string> = {
    APP_PACKAGE_ID: packageId,
    APP_PORTS_TOKEN: outboundToken(secret, packageId),
    APP_PORTS_INBOUND_TOKEN: inboundToken(secret, packageId),
    APP_SECRETS_KEY: secretsKey(secret, packageId),
  };
  const url = portsUrl || process.env.APPS_CORE_PORTS_URL;
  if (url) env.APP_PORTS_URL = url;
  return env;
}

/**
 * Пределы памяти и процессора контейнера приложения. По умолчанию их нет
 * (решение владельца 26.11.2026): потребление настоящих приложений ещё не
 * замерено, а предел наугад убивал бы приложение, которому его мало. Узел
 * задаёт предел переменными, когда замер есть. Для ориентира:
 * `@voskhod/exampleapp` — 36–56 МБ в покое, 85 МБ под нагрузкой.
 */
function limitFromEnv(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * `GET <subgraph-origin>/_health` — канонический healthcheck расширения
 * (HealthController в extension-sdk). GraphQL-endpoint для GET-probe
 * не годится: Apollo отвечает 400/405 на GET без query.
 */
export function deriveHealthUrl(subgraphUrl: string): string {
  try {
    return `${new URL(subgraphUrl).origin}/_health`;
  } catch {
    return subgraphUrl;
  }
}

/** Кооператив этого узла из окружения оркестратора; пусто — узел не назван. */
function nodeCoopname(): string {
  return process.env.COOPNAME ?? '';
}

/**
 * Имя контейнера расширения по пакету каталога и кооперативу узла:
 * `@voskhod/exampleapp` на узле `partner1` → `ext-partner1-exampleapp`. Одна
 * функция на установку и снятие: снятие обязано найти ровно тот контейнер,
 * который поставила установка.
 *
 * Кооператив в имени — с 26.11.2026: имя контейнера одно на весь docker
 * машины, и два узла на одной машине (связка стендов, CI) с именем
 * `ext-exampleapp` отбирали контейнер друг у друга. Без названного
 * кооператива имя прежнее — `ext-<пакет>`.
 */
export function extensionContainerName(packageId: string, coopname: string = nodeCoopname()): string {
  const name = packageId.includes('/') ? packageId.slice(packageId.indexOf('/') + 1) : packageId;
  const owner = coopname.length > 0 ? `${coopname}-` : '';
  return `ext-${owner}${name}`.replace(/[^a-zA-Z0-9_.-]/g, '-');
}

/**
 * Метка контейнера приложения каталога, значение — пакет (`@scope/name`).
 * По ней оркестратор после перезапуска узнаёт, какие приложения стоят на
 * узле, и снимает те, у которых подписки больше нет.
 */
/** Имя прежней версии на время обновления: `<имя контейнера>-prev` (487-54). */
export const PREVIOUS_SUFFIX = '-prev';

/** Прежняя версия, ожидающая исхода обновления. */
interface PreviousContainer {
  /** Имя, под которым прежний контейнер ждёт исхода. */
  name: string;
  /** Работал ли прежний контейнер: выключенное председателем приложение не запускается при возврате. */
  running: boolean;
}

export const EXTENSION_PACKAGE_LABEL = 'coop.extension.package';

/**
 * Метка контейнера приложения: кооператив узла, который его поставил. По ней
 * оркестратор видит только свои контейнеры, когда на машине несколько узлов.
 */
export const EXTENSION_COOP_LABEL = 'coop.extension.coopname';

/** Метки своего узла для отбора контейнеров; узел не назван — без отбора. */
function ownContainers(): Record<string, string> | undefined {
  const coopname = nodeCoopname();
  return coopname.length > 0 ? { [EXTENSION_COOP_LABEL]: coopname } : undefined;
}

export type InstallOutcome =
  | {
      status: 'applied';
      packageId: string;
      healthAfterMs: number;
      /** Контейнер создан заново (первая установка или новая версия): шлюз пересобирает схему. */
      containerReplaced?: boolean;
    }
  | { status: 'failed'; packageId: string; reason: InstallFailureReason; error: string };

export type InstallFailureReason =
  | 'oci-token'
  | 'docker-pull'
  | 'compose-up'
  /** Версия просит права ядра сверх согласия председателя: прежняя версия работает, установка повторится после согласия. */
  | 'consent-required'
  /** Базу приложения не удалось выдать: PostgreSQL узла отказал или узел не настроен. */
  | 'database'
  /** Доступ к шине событий не удалось выдать: Redis узла отказал или узел не настроен. */
  | 'events'
  | 'healthcheck'
  | 'registry-write';

/**
 * Как часто оркестратор повторяет выдачу ролей Redis установленным
 * приложениям: роли живут в памяти Redis и после его перезапуска пропадают.
 */
const EVENT_ROLES_REFRESH_MS = 60_000;

@Injectable()
export class InstallOrchestratorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InstallOrchestratorService.name);
  /** Темы шины установленных приложений — для повторной выдачи ролей Redis. */
  private readonly packageQueues = new Map<string, Promise<unknown>>();
  private readonly eventTopics = new Map<string, string[]>();
  /**
   * Приложения в режиме разработки: пакет → установка из исходников. Опрос
   * каталога такие приложения не трогает, пока разработчик не выключит режим.
   */
  private readonly devSessions = new Map<string, InstallExtensionInput & { dev: AppDevSource }>();
  /** Фронты в режиме разработки: пакет → контейнер dev-сервера и путь рамки. */
  private readonly devFronts = new Map<string, { container: string; base: string }>();
  private eventRolesTimer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DOCKER_RUNNER) private readonly docker: DockerRunnerPort,
    @Inject(HEALTH_PROBE) private readonly health: HealthProbePort,
    @Inject(OCI_TOKEN_CLIENT) private readonly oci: OciTokenClientPort,
    private readonly registry: SubgraphRegistryService,
    @Optional() @Inject(APP_GRANTS) private readonly grants?: AppGrantsPort,
    @Optional() @Inject(APP_DATABASE) private readonly databases?: AppDatabasePort,
    @Optional() @Inject(APP_EVENTS) private readonly appEvents?: AppEventsPort,
    @Optional() @Inject(STOPPED_APPS) private readonly stopped?: StoppedAppsPort,
    @Optional() @Inject(APP_PORTS_STORE) private readonly appPorts?: AppPortsStorePort,
    @Optional() @Inject(InstallProgressService) private readonly progress?: InstallProgressService,
  ) {}

  onModuleInit(): void {
    if (this.appEvents === undefined) return;
    this.eventRolesTimer = setInterval(() => void this.refreshEventRoles(), EVENT_ROLES_REFRESH_MS);
  }

  onModuleDestroy(): void {
    if (this.eventRolesTimer) clearInterval(this.eventRolesTimer);
    this.eventRolesTimer = null;
  }

  /**
   * Повторить выдачу ролей Redis установленным приложениям. Вызов без
   * изменений ничего не меняет; после перезапуска Redis возвращает роли.
   */
  async refreshEventRoles(): Promise<void> {
    for (const [packageId, topics] of this.eventTopics) {
      try {
        await this.appEvents?.ensure(packageId, topics);
      } catch (e) {
        this.logger.warn(`роль шины событий ${packageId} не обновлена: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  /**
   * Установить версию пакета. Шаги и неудача попадают в ход установки
   * ({@link InstallProgressService}): стол показывает председателю, что узел
   * устанавливает и на каком шаге. Ожидание согласия председателя неудачей не
   * считается — его стол показывает по запросу прав.
   */
  install(input: InstallExtensionInput): Promise<InstallOutcome> {
    return this.serial(input.packageId, () => this.queuedInstall(input));
  }

  /**
   * Одна очередь действий на пакет (487-56, находка О9): установка, снятие,
   * выключение и включение одного приложения идут по одному. До 05.12.2026
   * «Выключить» во время установки оставляло контейнер работающим при отметке
   * «выключено». Разные пакеты друг друга не ждут.
   */
  private serial<T>(packageId: string, work: () => Promise<T>): Promise<T> {
    const prior = this.packageQueues.get(packageId) ?? Promise.resolve();
    const next = prior.catch(() => undefined).then(work);
    const tail = next.catch(() => undefined);
    this.packageQueues.set(packageId, tail);
    void tail.then(() => {
      if (this.packageQueues.get(packageId) === tail) this.packageQueues.delete(packageId);
    });
    return next;
  }

  private async queuedInstall(input: InstallExtensionInput): Promise<InstallOutcome> {
    // Выпуск не замещает исходники разработчика: версия из каталога
    // установится после выключения режима разработки. Плановая сверка и
    // просьба председателя обновить приложение выпуск тоже не устанавливают.
    if (input.dev === undefined && this.devSessions.has(input.packageId)) {
      this.logger.log(`install ${input.packageId}@${input.version} отложен: приложение в режиме разработки`);
      return { status: 'applied', packageId: input.packageId, healthAfterMs: 0, containerReplaced: false };
    }
    const outcome = input.dev !== undefined ? await this.installDev({ ...input, dev: input.dev }) : await this.runInstall(input);
    if (outcome.status === 'failed' && outcome.reason !== 'consent-required') {
      this.progress?.failed(input.packageId, input.version, outcome.reason, outcome.error);
    }
    return outcome;
  }

  private async runInstall(input: InstallExtensionInput): Promise<InstallOutcome> {
    this.logger.log(`install start: ${input.packageId}@${input.version} → ${input.url}`);

    // 1. (опц.) docker pull: preflight-обмен JWT на OCI token (валидация
    //    подписки/scope с внятной ошибкой), затем docker login+pull тем же JWT.
    // Контейнер уже работает на этом образе — образ не скачивается (487-56,
    // находка О11): установку вызывает и первый опрос после перезапуска
    // оркестратора, и при недоступном каталоге работающие приложения
    // отмечались сбоем скачивания.
    if (input.imageRef !== undefined && !(await this.runsAsRequested(input))) {
      if (input.cooperativeJwt === undefined || input.coopname === undefined) {
        return this.failed(
          input.packageId,
          'oci-token',
          'cooperativeJwt и coopname обязательны при заданном imageRef',
        );
      }
      this.progress?.step(input.packageId, 'pull');
      try {
        await this.oci.issueToken({
          packageId: input.packageId,
          coopname: input.coopname,
          jwt: input.cooperativeJwt,
        });
        await this.docker.pullImage({
          imageRef: input.imageRef,
          username: input.coopname,
          password: input.cooperativeJwt,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const reason: InstallFailureReason = msg.includes('docker') ? 'docker-pull' : 'oci-token';
        return this.failed(input.packageId, reason, msg);
      }
    }

    let containerReplaced = false;
    let previous: PreviousContainer | null = null;
    this.progress?.step(input.packageId, 'start');
    // 2. (опц.) запуск контейнера: compose-сервис, если описан заранее,
    //    иначе прямой docker run по containerName (путь auto-install'а).
    if (input.composeService !== undefined && input.composeFile !== undefined) {
      try {
        await this.docker.composeUp({
          composeFile: input.composeFile,
          serviceName: input.composeService,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return this.failed(input.packageId, 'compose-up', msg);
      }
    } else if (input.containerName !== undefined && input.imageRef !== undefined) {
      try {
        // Контейнер уже работает на этом образе — не трогаем его. Установку
        // вызывает и первый опрос после перезапуска оркестратора: без этой
        // проверки каждый его перезапуск пересоздавал все приложения узла,
        // и они теряли состояние в памяти и простаивали (25.11.2026).
        const state = await this.docker.containerState(input.containerName);
        // Контейнер вне сети приложений узла пересоздаётся: узел перевёл приложения
      // в закрытую сеть, а этот контейнер запущен до перевода (487-37).
      const offNetwork = input.containerNetwork !== undefined && state?.networks !== undefined && !state.networks.includes(input.containerNetwork);
      containerReplaced = !(state?.running === true && state.imageRef === input.imageRef) || offNetwork;
        const topics = eventTopicsOf(input.corePorts?.ports);
        if (!containerReplaced) {
          this.logger.log(`контейнер ${input.containerName} уже работает на ${input.imageRef} — оставляем`);
          // Работающее приложение согласие уже получило: роль шины только
          // подтверждается (Redis мог перезапуститься) и запоминается.
          if (topics.length > 0 && this.appEvents !== undefined) {
            this.eventTopics.set(input.packageId, topics);
            await this.appEvents.ensure(input.packageId, topics).catch((e: unknown) => {
              this.logger.warn(`роль шины событий ${input.packageId} не подтверждена: ${e instanceof Error ? e.message : String(e)}`);
            });
          }
        } else {
          // Новый ключ ядро выпускает рядом с прежним (487-54): работающая
          // версия ходит в ядро прежним ключом, пока новая не встанет.
          const prepared = await this.containerEnv(input, topics);
          if ('failure' in prepared) {
            await this.grants?.rollback(input.packageId);
            return prepared.failure;
          }
          // Прежняя версия не удаляется до проверки новой (487-54): до
          // 05.12.2026 обновление сначала удаляло работающий контейнер, и
          // невставшая версия оставляла кооператив без приложения.
          if (state !== null) previous = await this.retirePrevious(input.containerName, state.running);
          await this.docker.runContainer({
            imageRef: input.imageRef,
            name: input.containerName,
            network: input.containerNetwork,
            env: prepared.env,
            labels: { [EXTENSION_PACKAGE_LABEL]: input.packageId, ...(ownContainers() ?? {}) },
            memoryMb: limitFromEnv('EXTENSION_MEMORY_MB'),
            cpus: limitFromEnv('EXTENSION_CPUS'),
          });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // Ядро отказывает в ключе до замены контейнера: прежняя версия работает с прежним ключом.
        if (e instanceof AppConsentRequiredError) return this.failed(input.packageId, 'consent-required', msg);
        if (previous !== null) await this.restorePrevious(input, previous);
        return this.failed(input.packageId, 'compose-up', msg);
      }
    }

    return this.register(input, { rollback: true, containerReplaced, previous });
  }

  /** Контейнер пакета работает на нужном образе и в сети приложений узла. */
  private async runsAsRequested(input: InstallExtensionInput): Promise<boolean> {
    if (input.containerName === undefined || input.imageRef === undefined) return false;
    const state = await this.docker.containerState(input.containerName);
    if (state?.running !== true || state.imageRef !== input.imageRef) return false;
    return input.containerNetwork === undefined || state.networks === undefined || state.networks.includes(input.containerNetwork);
  }

  /**
   * Прежняя версия ждёт, пока встаёт новая (487-54): контейнер
   * останавливается и получает имя `<имя>-prev`, основное имя — и адрес
   * приложения в сети узла — переходит к новой версии. Остаток прежнего
   * обновления под тем же именем снимается.
   */
  private async retirePrevious(name: string, running: boolean): Promise<PreviousContainer> {
    const parked = `${name}${PREVIOUS_SUFFIX}`;
    await this.docker.removeContainer(parked);
    await this.docker.stopContainer(name);
    await this.docker.renameContainer(name, parked);
    return { name: parked, running };
  }

  /**
   * Новая версия не встала (487-54): её контейнер снимается, прежняя
   * возвращается под своё имя и, если работала, запускается; заявка в ядре —
   * с прежним ключом и правами.
   */
  private async restorePrevious(input: InstallExtensionInput, previous: PreviousContainer): Promise<void> {
    const name = input.containerName as string;
    try {
      await this.docker.removeContainer(name);
      await this.docker.renameContainer(previous.name, name);
      if (previous.running) await this.docker.startContainer(name);
      this.logger.warn(`${input.packageId}@${input.version} не встала — прежняя версия возвращена`);
    } catch (e) {
      this.logger.error(`${input.packageId}: прежняя версия не возвращена — ${e instanceof Error ? e.message : String(e)}`);
    }
    await this.grants?.rollback(input.packageId);
  }

  /**
   * Окружение контейнера приложения: база, токен портов ядра, порты
   * приложений, шина событий. Одно на установку выпуска и на режим разработки.
   *
   * @throws AppConsentRequiredError — версия запрашивает права сверх согласия председателя.
   */
  private async containerEnv(
    input: InstallExtensionInput,
    topics: string[],
  ): Promise<{ env: Record<string, string> } | { failure: InstallOutcome }> {
    const env = { ...(input.containerEnv ?? {}) };
    if (input.database === true) {
      // Без выдачи баз узел не запускает приложение с базой: без
      // DATABASE_URL оно упало бы на старте и крутилось в перезапусках.
      if (this.databases === undefined) {
        return { failure: this.failed(input.packageId, 'database', 'узел не выдаёт базы приложениям: SERVER_SECRET не задан') };
      }
      try {
        env.DATABASE_URL = await this.databases.ensure(input.packageId);
      } catch (e) {
        return { failure: this.failed(input.packageId, 'database', e instanceof Error ? e.message : String(e)) };
      }
    }
    if (this.grants !== undefined) {
      env.CORE_PORTS_URL = this.grants.coreUrl;
      env.CORE_PORTS_TOKEN = await this.grants.issue({
        packageId: input.packageId,
        version: input.version,
        ports: input.corePorts?.ports ?? [],
        chainActions: input.corePorts?.chainActions ?? [],
        registries: input.corePorts?.registries,
      });
    }
    // Порты приложений и секреты (01.12.2026): адрес посредника, свои
    // токены и ключ шифрования — выводятся из секрета узла, сам секрет
    // приложению не передаётся.
    Object.assign(env, appPortsEnv(input.packageId, this.grants?.coreUrl));
    // Шкала времени стенда — та же, что у ядра (пусто в тестовой и основной сети).
    Object.assign(env, standTimeEnv(process.env));
    // Доступ к шине событий — после ключа портов: ядро уже проверило
    // согласие председателя на заявку, в которой стоят и темы шины.
    if (topics.length > 0) {
      if (this.appEvents === undefined) {
        return { failure: this.failed(input.packageId, 'events', 'узел не выдаёт доступ к шине событий: APPS_REDIS_ADMIN_URL не задан') };
      }
      try {
        Object.assign(env, await this.appEvents.ensure(input.packageId, topics));
        this.eventTopics.set(input.packageId, topics);
      } catch (e) {
        return { failure: this.failed(input.packageId, 'events', e instanceof Error ? e.message : String(e)) };
      }
    }
    return { env };
  }

  /**
   * Дождаться здоровья подграфа и записать его в реестр: шлюз подключит схему.
   * `rollback` — снять контейнер, если подграф не ответил; в режиме
   * разработки контейнер остаётся: разработчик читает его журнал и правит код.
   */
  private async register(
    input: InstallExtensionInput,
    opts: { rollback: boolean; containerReplaced: boolean; previous?: PreviousContainer | null },
  ): Promise<InstallOutcome> {
    const timeoutMs = input.healthcheckTimeoutMs ?? 60_000;
    // 3. healthcheck poll по /_health subgraph'а (не по GraphQL-endpoint'у).
    const healthUrl = input.healthUrl ?? deriveHealthUrl(input.url);
    this.progress?.step(input.packageId, 'health');
    const health = await this.health.waitUntilHealthy({ url: healthUrl, timeoutMs });
    if (!health.ok) {
      if (opts.previous) await this.restorePrevious(input, opts.previous);
      else if (opts.rollback) await this.rollbackComposeIfAny(input);
      return this.failed(
        input.packageId,
        'healthcheck',
        `${health.reason}${health.lastError ? `: ${health.lastError}` : ''}`,
      );
    }

    // 4. upsert в subgraph_registry — Apollo Gateway за ≤10 сек подхватит.
    try {
      await this.registry.upsert(input.packageId, input.version, input.url);
      await this.registry.setHealthStatus(input.packageId, 'ok');
      await this.recordAppPorts(input);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (opts.previous) await this.restorePrevious(input, opts.previous);
      else if (opts.rollback) await this.rollbackComposeIfAny(input);
      return this.failed(input.packageId, 'registry-write', msg);
    }

    // Новая версия встала: прежняя снимается, её ключ ядро больше не принимает.
    if (opts.previous) await this.docker.removeContainer(opts.previous.name);
    if (opts.containerReplaced) await this.grants?.commit(input.packageId);

    this.logger.log(`install applied: ${input.packageId}@${input.version} (health ${health.elapsedMs}ms)`);
    return { status: 'applied', packageId: input.packageId, healthAfterMs: health.elapsedMs, containerReplaced: opts.containerReplaced };
  }

  /**
   * Режим разработки (`app-kit dev`): контейнер с тем же именем, в той же
   * сети и с тем же окружением, что у выпуска, но из образа с Node.js, с
   * примонтированными исходниками и командой наблюдения за файлами. Права
   * ядро выдаёт по манифесту из исходников без согласия председателя — только
   * пока режим разработки включён на узле.
   */
  private installDev(input: InstallExtensionInput & { dev: AppDevSource }): Promise<InstallOutcome> {
    return this.trackDev(input.packageId, () => this.runInstallDev(input));
  }

  /** Ход установки из исходников — тот же, что у выпуска: стол показывает шаги и неудачу. */
  private trackDev(packageId: string, work: () => Promise<InstallOutcome>): Promise<InstallOutcome> {
    return this.progress ? this.progress.track(packageId, DEV_VERSION, work) : work();
  }

  private async runInstallDev(input: InstallExtensionInput & { dev: AppDevSource }): Promise<InstallOutcome> {
    if (input.containerName === undefined) {
      return this.failed(input.packageId, 'compose-up', 'режим разработки: имя контейнера не задано');
    }
    this.devSessions.set(input.packageId, input);
    this.logger.log(`режим разработки ${input.packageId}: исходники ${input.dev.sourceDir}, образ ${input.dev.image}`);
    try {
      this.progress?.step(input.packageId, 'start');
      const prepared = await this.containerEnv(input, eventTopicsOf(input.corePorts?.ports));
      if ('failure' in prepared) return prepared.failure;
      await this.docker.runContainer({
        imageRef: input.dev.image,
        name: input.containerName,
        network: input.containerNetwork,
        // Пользователь разработчика без домашней папки в образе: кэш npm — во временной папке.
        env: { HOME: '/tmp', ...prepared.env },
        labels: { [EXTENSION_PACKAGE_LABEL]: input.packageId, ...(ownContainers() ?? {}) },
        memoryMb: limitFromEnv('EXTENSION_MEMORY_MB'),
        cpus: limitFromEnv('EXTENSION_CPUS'),
        ...devMount(input.dev.sourceDir),
        command: input.dev.command,
        user: input.dev.user,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof AppConsentRequiredError) return this.failed(input.packageId, 'consent-required', msg);
      return this.failed(input.packageId, 'compose-up', msg);
    }
    return this.register(input, { rollback: false, containerReplaced: true });
  }

  /**
   * Повторить подключение бэкенда в режиме разработки: процесс наблюдения
   * перезапустил приложение (схема могла измениться) либо первый подъём не
   * дождался здоровья. Контейнер не пересоздаётся.
   */
  async devReload(packageId: string): Promise<InstallOutcome> {
    const input = this.devSessions.get(packageId);
    if (input === undefined) return this.failed(packageId, 'compose-up', 'режим разработки для приложения не включён');
    const outcome = await this.trackDev(packageId, () => this.register(input, { rollback: false, containerReplaced: true }));
    if (outcome.status === 'failed') this.progress?.failed(packageId, DEV_VERSION, outcome.reason);
    return outcome;
  }

  /**
   * Запустить dev-сервер Vite фронта приложения из исходников разработчика.
   * Контейнер — в сети приложений, без метки пакета: опрос каталога его не
   * считает установленным приложением.
   */
  async startDevFrontend(packageId: string, frontend: AppDevFrontend): Promise<void> {
    const container = devFrontendContainerName(packageId);
    await this.docker.runContainer({
      imageRef: frontend.image,
      name: container,
      network: this.devNetwork(packageId),
      env: { HOME: '/tmp' },
      labels: { [DEV_FRONTEND_LABEL]: packageId, ...(ownContainers() ?? {}) },
      ...devFrontendMounts(frontend),
      // Vite — из node_modules фронта: версия та же, что у сборки выпуска.
      command: devFrontendCommand(frontend),
      user: frontend.user,
    });
    this.devFronts.set(packageId, { container, base: frontend.base });
    this.logger.log(`режим разработки ${packageId}: фронт ${frontend.sourceDir} → ${container}:${DEV_FRONTEND_PORT}${frontend.base}`);
  }

  /** Адрес dev-сервера фронта и путь рамки; `null` — фронт пакета не в режиме разработки. */
  devFrontend(packageId: string): { origin: string; base: string } | null {
    const front = this.devFronts.get(packageId);
    return front ? { origin: `http://${front.container}:${DEV_FRONTEND_PORT}`, base: front.base } : null;
  }

  /** Сеть контейнеров режима разработки — сеть приложений узла. */
  private devNetwork(packageId: string): string | undefined {
    return this.devSessions.get(packageId)?.containerNetwork ?? (process.env.EXTENSIONS_DOCKER_NETWORK || undefined);
  }

  /**
   * Выключить режим разработки: контейнеры из исходников снимаются, бэкенд —
   * вместе с заявкой ядра. `false` — режим для пакета не был включён.
   * Выпущенную версию устанавливает опрос каталога (наблюдатель забывает установку пакета).
   */
  async devStop(packageId: string): Promise<boolean> {
    const front = this.devFronts.get(packageId);
    const backend = this.devSessions.has(packageId);
    if (front === undefined && !backend) return false;
    if (front !== undefined) {
      this.devFronts.delete(packageId);
      await this.docker.removeContainer(front.container);
    }
    if (backend) {
      this.devSessions.delete(packageId);
      await this.uninstall(packageId);
    }
    return true;
  }

  /** Пакет работает из исходников разработчика. */
  isDevSession(packageId: string): boolean {
    return this.devSessions.has(packageId);
  }

  /**
   * Снять расширение с узла: запись реестра выключается (шлюз убирает его
   * схему), контейнер останавливается и удаляется. До 25.11.2026 снятие
   * только выключало запись — контейнер отписавшегося приложения работал
   * дальше и держал память узла.
   */
  uninstall(packageId: string): Promise<void> {
    return this.serial(packageId, () => this.runUninstall(packageId));
  }

  private async runUninstall(packageId: string): Promise<void> {
    // Схема снимается со шлюза сразу; строка реестра удаляется после
    // контейнера: отказ docker оставляет приложение в списке установленных,
    // и наблюдатель повторяет снятие (487-56, находки О5, О7).
    await this.registry.deactivate(packageId);
    const container = extensionContainerName(packageId);
    await this.docker.removeContainer(container);
    await this.registry.remove(packageId);
    // Заявка стирается после контейнера: токен приложения больше не действует.
    await this.grants?.revoke(packageId);
    await this.appPorts?.remove(packageId);
    // Выключение действует, пока приложение установлено: новая подписка
    // устанавливает его включённым, как и стол узла.
    await this.stopped?.remove(packageId);
    this.eventTopics.delete(packageId);
    await this.appEvents?.revoke(packageId).catch((e: unknown) => {
      this.logger.warn(`роль шины событий ${packageId} не стёрта: ${e instanceof Error ? e.message : String(e)}`);
    });
    this.progress?.forget(packageId);
    this.logger.log(`uninstall: ${packageId} — контейнер ${container} снят, запись реестра удалена`);
  }

  /**
   * Выключить приложение (487-42, слово владельца 01.12.2026): контейнер
   * останавливается сразу, шлюз снимает схему, база и данные остаются.
   * Подписка не меняется — оплаченный период идёт дальше.
   */
  stop(packageId: string): Promise<void> {
    return this.serial(packageId, () => this.runStop(packageId));
  }

  private async runStop(packageId: string): Promise<void> {
    await this.stopped?.add(packageId);
    await this.registry.deactivate(packageId);
    await this.docker.stopContainer(extensionContainerName(packageId));
    this.logger.log(`stop: ${packageId} — контейнер остановлен, схема снята со шлюза`);
  }

  /**
   * Включить приложение: контейнер запускается, схема возвращается в шлюз.
   * `false` — контейнера на узле нет (снят, пока приложение было выключено):
   * наблюдатель установит приложение заново ближайшим опросом.
   */
  start(packageId: string): Promise<boolean> {
    return this.serial(packageId, () => this.runStart(packageId));
  }

  private async runStart(packageId: string): Promise<boolean> {
    await this.stopped?.remove(packageId);
    const container = extensionContainerName(packageId);
    if ((await this.docker.containerState(container)) === null) {
      this.logger.log(`start: ${packageId} — контейнера нет, установка заново`);
      return false;
    }
    await this.docker.startContainer(container);
    await this.registry.activate(packageId);
    this.logger.log(`start: ${packageId} — контейнер запущен, схема в шлюзе`);
    return true;
  }

  /**
   * Запомнить порты приложения из манифеста установленной версии. Приложение
   * без портов запись не держит: прежняя версия могла их объявлять.
   */
  private async recordAppPorts(input: InstallExtensionInput): Promise<void> {
    if (this.appPorts === undefined) return;
    const provides = input.appPorts?.provides ?? [];
    const uses = input.appPorts?.uses ?? [];
    const publicPaths = input.appPorts?.publicPaths ?? [];
    if (provides.length === 0 && uses.length === 0 && publicPaths.length === 0) {
      await this.appPorts.remove(input.packageId);
      return;
    }
    await this.appPorts.save({ packageId: input.packageId, provides, uses, baseUrl: new URL(input.url).origin, publicPaths });
  }

  /** Выключенные председателем приложения: наблюдатель их не поднимает. */
  stoppedPackages(): Promise<string[]> {
    return this.stopped?.list() ?? Promise.resolve([]);
  }

  /** Пакеты, чьи контейнеры стоят на узле (по метке {@link EXTENSION_PACKAGE_LABEL}). */
  /**
   * Установленные версии приложений из реестра: пакет → версия. Записи со
   * словом вместо номера версии (прежний реестр) пропускаются.
   */
  async installedVersions(): Promise<Map<string, string>> {
    const rows = await this.registry.listInstalled();
    return new Map(rows.filter((r) => /^\d+\.\d+\.\d+/.test(r.version)).map((r) => [r.packageId, r.version]));
  }

  /** Установленные пакеты: контейнеры с меткой пакета и строки реестра. */
  async installedPackages(): Promise<string[]> {
    const containers = await this.docker.listLabelValues(EXTENSION_PACKAGE_LABEL, { having: ownContainers() });
    const registered = (await this.registry.listInstalled()).map((r) => r.packageId);
    return [...new Set([...containers, ...registered])];
  }

  /**
   * Пакеты, чей контейнер сейчас работает либо перезапускается docker'ом.
   * По этому списку опрос каталога замечает контейнер, который остановили
   * или удалили мимо оркестратора.
   */
  runningPackages(): Promise<string[]> {
    return this.docker.listLabelValues(EXTENSION_PACKAGE_LABEL, { runningOnly: true, having: ownContainers() });
  }

  private async rollbackComposeIfAny(input: InstallExtensionInput): Promise<void> {
    try {
      if (input.composeService !== undefined && input.composeFile !== undefined) {
        await this.docker.composeDown({
          composeFile: input.composeFile,
          serviceName: input.composeService,
        });
      } else if (input.containerName !== undefined && input.imageRef !== undefined) {
        await this.docker.removeContainer(input.containerName);
      }
    } catch (e) {
      this.logger.error(
        `rollback failed for ${input.packageId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  private failed(
    packageId: string,
    reason: InstallFailureReason,
    error: string,
  ): InstallOutcome {
    if (reason === 'consent-required') this.logger.warn(`install postponed (${reason}) ${packageId}: ${error}`);
    else this.logger.error(`install failed (${reason}) ${packageId}: ${error}`);
    return { status: 'failed', packageId, reason, error };
  }
}
