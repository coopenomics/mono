/**
 * Права пайщика на страницы стола приложения-наследника (03.12.2026, 487-46).
 *
 * Встроенное расширение получало права стола у своего поставщика прав при
 * сборке стола (`getDesktop`). После выноса стол приложения строит рамка, и
 * сервер столов о нём не знает. Поэтому ядро прикладывает права к списку
 * фронтов (`installed-frontends`): тот же поставщик, тот же контекст — роль и
 * статус пайщика, настройка строки расширения.
 *
 * Права даёт только наследник вынесенного расширения (перечень
 * `heir-extensions.catalog.ts`).
 * Поставщик не ответил — прав нет, страницы стола закрыты, остальные
 * приложения подключаются как обычно.
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  EXTENSION_REPOSITORY,
  platformSettings,
  type ExtensionDomainRepository,
} from '@coopenomics/extension-kit';
import {
  DESKTOP_GRANTS_FILTER_REGISTRY_PORT,
  type IDesktopGrantsFilterRegistryPort,
  type IDesktopGrantsHook,
  type InnerDesktopGrantsContext,
} from '@coopenomics/innercoop';
import { HEIR_EXTENSIONS, type HeirExtension } from './heir-extensions.catalog';

/** Пайщик из ключа доступа запроса. */
export interface AppPackageGrantsRequester {
  username?: string;
  /** Роль в кооперативе — как в контексте поставщика прав. */
  userRole?: string;
  /** Состояние учётной записи пайщика. */
  userStatus?: string;
}

/** Токен перечня вынесенных расширений: в модуле — `HEIR_EXTENSIONS`. */
export const HEIR_EXTENSIONS_TOKEN = Symbol.for('AppsCatalogProxy.HeirExtensions');

/** Провайдер перечня для модуля. */
export const heirExtensionsProvider = { provide: HEIR_EXTENSIONS_TOKEN, useValue: HEIR_EXTENSIONS };

@Injectable()
export class AppPackageGrantsService {
  private readonly logger = new Logger(AppPackageGrantsService.name);
  private readonly hooks = new Map<string, IDesktopGrantsHook>();

  constructor(
    @Inject(EXTENSION_REPOSITORY) private readonly extensions: ExtensionDomainRepository,
    /** Перечень вынесенных расширений; подменяется в тестах. */
    @Inject(HEIR_EXTENSIONS_TOKEN) private readonly legacy: Readonly<Record<string, HeirExtension>>,
    @Optional()
    @Inject(DESKTOP_GRANTS_FILTER_REGISTRY_PORT)
    private readonly grantsFilters?: IDesktopGrantsFilterRegistryPort & {
      narrow?: (extensionName: string, grants: string[], ctx: InnerDesktopGrantsContext) => Promise<string[]>;
    },
  ) {}

  /** Поставщик прав вынесенного расширения: регистратор хуков кладёт сетевой хук приложения. */
  register(hook: IDesktopGrantsHook): void {
    this.hooks.set(hook.extensionName, hook);
  }

  /**
   * Права пайщика на столы пакета. Пусто — пакет не наследник вынесенного
   * расширения, гость, поставщика нет или он отказал.
   */
  async grantsFor(packageId: string, requester: AppPackageGrantsRequester): Promise<string[]> {
    const granted: string[] = [];
    for (const [extensionName, data] of Object.entries(this.legacy)) {
      if (!data.heirs.includes(packageId)) continue;
      if (!requester.username && !data.allowGuestGrants) continue;
      const hook = this.hooks.get(extensionName);
      if (!hook) continue;
      try {
        const row = await this.extensions.findByName(extensionName);
        const ctx: InnerDesktopGrantsContext = {
          coopname: platformSettings().coopname,
          username: requester.username,
          userRole: requester.userRole,
          userStatus: requester.userStatus,
          config: (row?.config as Record<string, unknown> | undefined) ?? undefined,
        };
        const resolved = [...(await hook.resolveGrants(ctx))];
        const narrowed = this.grantsFilters?.narrow
          ? await this.grantsFilters.narrow(extensionName, resolved, ctx)
          : resolved;
        granted.push(...narrowed);
      } catch (error) {
        this.logger.warn(`Права пакета ${packageId} от расширения ${extensionName} не получены: ${(error as Error).message}`);
      }
    }
    return [...new Set(granted)];
  }
}
