/**
 * Права пайщика на страницы стола приложения-наследника (03.12.2026, 487-46).
 *
 * Встроенное расширение получало права стола у своего поставщика прав при
 * сборке стола (`getDesktop`). После выноса стол приложения строит рамка, и
 * сервер столов о нём не знает. Поэтому ядро прикладывает права к списку
 * фронтов (`installed-frontends`): тот же поставщик, тот же контекст — роль и
 * статус пайщика, настройка строки расширения.
 *
 * Права даёт только наследник вынесенного расширения (`heirs`, признак
 * `embedded` снят): пока расширение живёт в ядре, права отдаёт сборка стола.
 * Поставщик не ответил — прав нет, страницы стола закрыты, остальные
 * приложения подключаются как обычно.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  EXTENSION_REPOSITORY,
  platformSettings,
  type ExtensionDomainRepository,
} from '@coopenomics/extension-kit';
import type { IDesktopGrantsHook } from '@coopenomics/innercoop';
import { LEGACY_EXTENSION_DATA, type LegacyExtensionData } from './legacy-data.catalog';

/** Пайщик из ключа доступа запроса. */
export interface AppPackageGrantsRequester {
  username?: string;
  /** Роль в кооперативе — как в контексте поставщика прав. */
  userRole?: string;
  /** Состояние учётной записи пайщика. */
  userStatus?: string;
}

/** Токен перечня вынесенных расширений: в модуле — `LEGACY_EXTENSION_DATA`. */
export const LEGACY_EXTENSION_DATA_TOKEN = Symbol.for('AppsCatalogProxy.LegacyExtensionData');

/** Провайдер перечня для модуля. */
export const legacyExtensionDataProvider = { provide: LEGACY_EXTENSION_DATA_TOKEN, useValue: LEGACY_EXTENSION_DATA };

@Injectable()
export class AppPackageGrantsService {
  private readonly logger = new Logger(AppPackageGrantsService.name);
  private readonly hooks = new Map<string, IDesktopGrantsHook>();

  constructor(
    @Inject(EXTENSION_REPOSITORY) private readonly extensions: ExtensionDomainRepository,
    /** Перечень вынесенных расширений; подменяется в тестах. */
    @Inject(LEGACY_EXTENSION_DATA_TOKEN) private readonly legacy: Readonly<Record<string, LegacyExtensionData>>,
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
    if (!requester.username) return [];
    const granted: string[] = [];
    for (const [extensionName, data] of Object.entries(this.legacy)) {
      if (data.embedded || !data.heirs.includes(packageId)) continue;
      const hook = this.hooks.get(extensionName);
      if (!hook) continue;
      try {
        const row = await this.extensions.findByName(extensionName);
        granted.push(
          ...(await hook.resolveGrants({
            coopname: platformSettings().coopname,
            username: requester.username,
            userRole: requester.userRole,
            userStatus: requester.userStatus,
            config: (row?.config as Record<string, unknown> | undefined) ?? undefined,
          })),
        );
      } catch (error) {
        this.logger.warn(`Права пакета ${packageId} от расширения ${extensionName} не получены: ${(error as Error).message}`);
      }
    }
    return [...new Set(granted)];
  }
}
