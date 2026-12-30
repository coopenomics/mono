/**
 * Режим разработки приложений каталога (`app-kit dev`, решение владельца
 * 04.12.2026).
 *
 * Выпуск приложения — сборка образа с тестами, публикация, модерация,
 * установка — занимает минуты на каждую правку. На стенде разработки ядро
 * подключает приложение из исходников разработчика: бэкенд и dev-сервер фронта
 * запускает оркестратор, рамка стола получает фронт по прежнему адресу
 * `/v1/apps-frontend/<scope>/<name>/dev/…`, права и реестры ядро берёт из
 * манифеста исходников без модерации и без согласия председателя.
 *
 * Режим включает переменная `APPS_DEV_MODE=true` в окружении ядра и
 * оркестратора. Узел тестовой и основной сети (`NODE_ENV=production`, цепь
 * основной сети) с этим флагом не стартует: исходники разработчика вместо
 * выпуска и права без согласия там недопустимы.
 */
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { platformSettings } from '@coopenomics/extension-kit';
import { parseFederationManifest } from '@coopenomics/intercoop';
import type { InstalledFrontendMeta } from '../../infrastructure/apps-catalog-http.service';
import { normalizeDeclaration } from './app-port-grants.service';

/** Версия приложения из исходников — в адресе фронта и в реестре подграфов. */
export const APPS_DEV_VERSION = 'dev';

/**
 * Идентификатор основной сети Коопеномики — тот же, что в настройках ядра
 * (`src/config/config.ts`, `MAINNET_CHAIN_ID`): расширение пути ядра не импортирует.
 */
export const MAINNET_CHAIN_ID = '6e37f9ac0f0ea717bfdbf57d1dd5d7f0e2d773227d9659a63bbf86eec0326c1b';

/** Предел описателя фронта из исходников: столы и страницы, без файлов сборки. */
const DESCRIPTOR_MAX_BYTES = 1_000_000;

/** Флаг режима разработки: `true` либо `1`. */
export function appsDevModeFlag(value: unknown): boolean {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return text === 'true' || text === '1';
}

/**
 * Причина отказа стартовать с флагом режима разработки; `null` — флаг не
 * задан либо узел — стенд разработки. Узлы тестовой и основной сети плейбук
 * запускает с `NODE_ENV=production` (`config.ts`: NODE_ENV контуры не
 * различает, оба — production); основную сеть узнаём и по цепи.
 */
export function appsDevModeRefusal(env: { flag: unknown; nodeEnv: unknown; chainId: unknown }): string | null {
  if (!appsDevModeFlag(env.flag)) return null;
  // i18n-ignore: отказ режима разработки для разработчика в терминале app-kit и журнале запуска узла, пайщику не показывается
  if (env.nodeEnv === 'production') return 'APPS_DEV_MODE=true запрещён на узле с NODE_ENV=production (тестовая и основная сеть)';
  // i18n-ignore: отказ режима разработки для разработчика в терминале app-kit и журнале запуска узла, пайщику не показывается
  if (env.chainId === MAINNET_CHAIN_ID) return 'APPS_DEV_MODE=true запрещён в основной сети';
  return null;
}

/** Приложение, подключённое из исходников. */
export interface AppDevSession {
  packageId: string;
  scope: string;
  name: string;
  /** Описатель фронта (install.js) из манифеста исходников; `null` — фронта нет. */
  descriptor: string | null;
  /** Права рамки и бэкенда из манифеста исходников, без неизвестных портов. */
  ports: string[];
  chainActions: string[];
  /** Бэкенд запущен из исходников: перезапуск ждёт его готовности у оркестратора. */
  backend: boolean;
  startedAt: string;
}

/** Описатель фронта из исходников: только рамка, без сценария. */
function descriptorOf(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const record = typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (record?.coopenomicsFrontend !== 'frame' || (record.entry !== 'index.html' && typeof record.html !== 'string')) {
    // i18n-ignore: отказ режима разработки для разработчика в терминале app-kit и журнале запуска узла, пайщику не показывается
    throw new Error('описатель фронта — рамка (coopenomicsFrontend: frame) с входным файлом index.html либо страницей html');
  }
  const text = JSON.stringify(record);
  // i18n-ignore: отказ режима разработки для разработчика в терминале app-kit и журнале запуска узла, пайщику не показывается
  if (Buffer.byteLength(text) > DESCRIPTOR_MAX_BYTES) throw new Error('описатель фронта больше 1 МБ');
  return text;
}

/** Строки массива манифеста; прочее — пусто. */
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

@Injectable()
export class AppDevSessionService implements OnModuleInit {
  /** Режим разработки включён на узле. */
  readonly enabled: boolean;
  private readonly refusal: string | null;
  private readonly sessions = new Map<string, AppDevSession>();
  private readonly logger = new Logger(AppDevSessionService.name);

  constructor(config: ConfigService) {
    this.enabled = appsDevModeFlag(config.get<string>('APPS_DEV_MODE'));
    this.refusal = appsDevModeRefusal({
      flag: config.get<string>('APPS_DEV_MODE'),
      nodeEnv: config.get<string>('NODE_ENV'),
      chainId: config.get<string>('CHAIN_ID'),
    });
  }

  /** Ядро с флагом режима разработки на узле сети не стартует. */
  onModuleInit(): void {
    if (this.refusal !== null) throw new Error(`[apps-dev] ${this.refusal}`);
    // Строка журнала — проверка стенда: флаг режима разработки подхвачен.
    if (this.enabled) this.logger.warn('режим разработки приложений включён (APPS_DEV_MODE=true)');
  }

  /**
   * Подключить приложение из исходников: права и описатель фронта — из
   * манифеста разработчика. Повторное подключение заменяет прежнее.
   *
   * @throws Error — описатель фронта не рамка либо слишком велик.
   */
  open(
    scope: string,
    name: string,
    manifest: { coopenomics?: unknown; descriptor?: unknown; backend?: boolean },
    now: Date = new Date(),
  ): AppDevSession {
    const previous = this.sessions.get(`@${scope}/${name}`);
    const coopenomics = (manifest.coopenomics && typeof manifest.coopenomics === 'object' ? manifest.coopenomics : {}) as Record<string, unknown>;
    const federation = parseFederationManifest(coopenomics.federation);
    const { ports, chainActions } = normalizeDeclaration({
      ports: federation ? [...strings(coopenomics.ports), ...federation.ports] : strings(coopenomics.ports),
      chainActions: strings(coopenomics.chainActions),
    });
    const session: AppDevSession = {
      packageId: `@${scope}/${name}`,
      scope,
      name,
      descriptor: descriptorOf(manifest.descriptor),
      ports,
      chainActions,
      backend: manifest.backend ?? previous?.backend ?? false,
      startedAt: previous?.startedAt ?? now.toISOString(),
    };
    this.sessions.set(session.packageId, session);
    return session;
  }

  /** Отключить приложение из исходников; `false` — подключения не было. */
  close(packageId: string): boolean {
    return this.sessions.delete(packageId);
  }

  get(packageId: string): AppDevSession | null {
    return this.sessions.get(packageId) ?? null;
  }

  isActive(packageId: string): boolean {
    return this.sessions.has(packageId);
  }

  /**
   * Путь, по которому рамка открывает фронт из исходников: путь ядра из
   * публичного адреса (`/backend` стенда) и адрес версии `dev`. Dev-сервер
   * Vite строит по нему ссылки на модули и вебсокет горячей замены.
   */
  frontendBase(scope: string, name: string, backendUrl: string = platformSettings().backendUrl): string {
    let prefix = '';
    try {
      prefix = new URL(backendUrl).pathname.replace(/\/+$/, '');
    } catch {
      prefix = '';
    }
    return `${prefix}/v1/apps-frontend/${scope}/${name}/${APPS_DEV_VERSION}/`;
  }

  /** Имя узла публичного адреса ядра: рамка открывает вебсокет к нему. */
  publicHost(backendUrl: string = platformSettings().backendUrl): string | null {
    try {
      return new URL(backendUrl).host || null;
    } catch {
      return null;
    }
  }

  /**
   * Список фронтов стола с приложениями из исходников: версия `dev`, хэша
   * нет (описатель отдаёт ядро). Приложение, которого на узле нет, тоже
   * попадает на стол — так разрабатывается новое приложение до первого выпуска.
   */
  overlay(items: InstalledFrontendMeta[]): InstalledFrontendMeta[] {
    if (this.sessions.size === 0) return items;
    const dev = [...this.sessions.values()].filter((s) => s.descriptor !== null);
    const devIds = new Set(dev.map((s) => s.packageId));
    const rest = items.filter((item) => !devIds.has(item.packageId));
    return [
      ...rest,
      ...dev.map((s) => ({
        ...(items.find((item) => item.packageId === s.packageId) ?? {}),
        packageId: s.packageId,
        scope: s.scope,
        name: s.name,
        version: APPS_DEV_VERSION,
        sha256: '',
        cachedAt: s.startedAt,
      })),
    ];
  }
}
