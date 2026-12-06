import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { EXTENSION_REPOSITORY, type ExtensionDomainRepository } from '@coopenomics/extension-kit';
import { LEGACY_EXTENSION_DATA } from './legacy-data.catalog';
import { CatalogAppsStateService } from './catalog-apps-state.service';
import { NodeAppsService } from './node-apps.service';

/** Повтор, пока провайдер недоступен или отказал: наследник ждёт ближайшей попытки. */
const RETRY_MS = 10 * 60_000;

/**
 * Наследники снятых расширений ядра (03.12.2026, 487-43, слово владельца:
 * «кооперативный участок как приложение сам установился, если он установлен
 * сейчас в старой форме ядра»).
 *
 * Расширение снимается из ядра и становится приложением каталога; строка
 * расширения в таблице `extensions` кооператива остаётся. Если расширение
 * было установлено и включено, узел при старте сам оформляет подписку на
 * наследника и принимает права, которые наследник заявил в каталоге, — без
 * председателя (`NodeAppsService.installWithoutChairman`). Данные расширения
 * наследник забирает при первом запуске портом `legacyData.<расширение>`.
 *
 * Установка идёт один раз: наследник, который уже есть в состоянии приложений
 * узла (подписан когда-либо, включён или выключен), повторно не устанавливается —
 * председатель, снявший приложение, его обратно не получит. Наследник — первый
 * пакет из `heirs` перечня данных снятых расширений.
 */
@Injectable()
export class LegacyHeirsService implements OnModuleDestroy {
  private readonly logger = new Logger(LegacyHeirsService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(EXTENSION_REPOSITORY) private readonly extensions: ExtensionDomainRepository,
    private readonly state: CatalogAppsStateService,
    private readonly apps: NodeAppsService,
  ) {}

  /** Запуск при старте расширения «Приложения»: ответ не ждёт провайдера. */
  start(): void {
    void this.run();
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /**
   * Один обход перечня.
   *
   * @returns пакеты, установка которых не удалась и ждёт повтора.
   */
  async installPending(): Promise<string[]> {
    const failed: string[] = [];
    for (const [extension, data] of Object.entries(LEGACY_EXTENSION_DATA)) {
      const heir = data.heirs[0];
      if (!heir || data.embedded) continue;
      const row = await this.extensions.findByName(extension);
      if (!row?.enabled) continue;
      if (await this.state.get(heir)) continue;
      this.logger.log(`расширение ${extension} включено у кооператива — устанавливается наследник ${heir}`);
      const ok = await this.apps.installWithoutChairman(heir).catch((e: unknown) => {
        this.logger.warn(`наследник ${heir}: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      });
      if (!ok) failed.push(heir);
    }
    return failed;
  }

  private async run(): Promise<void> {
    const failed = await this.installPending().catch((e: unknown) => {
      this.logger.warn(`наследники снятых расширений: ${e instanceof Error ? e.message : String(e)}`);
      return ['?'];
    });
    if (failed.length === 0) return;
    // timing: backoff — провайдер недоступен или отказал, повтор без участия председателя
    this.timer = setTimeout(() => void this.run(), RETRY_MS);
    this.timer.unref?.();
  }
}
