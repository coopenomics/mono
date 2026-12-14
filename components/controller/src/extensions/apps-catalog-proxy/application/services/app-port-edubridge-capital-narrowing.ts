/**
 * Сужающие политики «Стола образования» для сосуществования с «Благоростом»
 * после выноса в приложение каталога (487-44).
 *
 * - Права столов «Благороста» (`filterGrants`, асинхронно): спрашивает
 *   приложение по порту `edubridge-capital-narrowing`. Приложение не
 *   подключено или не ответило — права «Благороста» остаются нетронутыми.
 * - Витрина вступления (`filterPrograms`/`filterAgreements`, синхронно):
 *   проверяет, установлено ли приложение `@voskhod/edubridge` и включена ли
 *   настройка `capital_integration` в строке `edubridge` реестра расширений
 *   (с коротким кэшем 10 с).
 */
import { Logger } from '@nestjs/common';
import type { ExtensionDomainRepository, TableStore } from '@coopenomics/extension-kit';
import type {
  IDesktopGrantsFilterHook,
  InnerAgreementRegistration,
  InnerDesktopGrantsContext,
  InnerDesktopGrantsFilterTarget,
  InnerProgramRegistration,
  IRegistrationOfferFilterHook,
} from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import type { AppPortGrantRecord } from '../../infrastructure/records/app-port-grant.record';
import type { CatalogAppRecord } from '../../infrastructure/records/catalog-app.record';
import { EDUBRIDGE_EXTENSION_ROW } from './marketplace.remote';

export const EDUBRIDGE_CAPITAL_NARROWING_PORT = 'edubridge-capital-narrowing';
const CAPITAL_EXTENSION_NAME = 'capital';
const EDUBRIDGE_PACKAGE_ID = '@voskhod/edubridge';
const FILTER_TIMEOUT_MS = 3000;
const TTL_MS = 1_000;

export class AppPortEdubridgeCapitalNarrowing implements IDesktopGrantsFilterHook, IRegistrationOfferFilterHook {
  readonly extensionName = EDUBRIDGE_EXTENSION_ROW;
  private readonly logger = new Logger(AppPortEdubridgeCapitalNarrowing.name);
  private narrowOffers = false;
  private checkedAt = 0;

  constructor(
    private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>,
    private readonly grants: TableStore<AppPortGrantRecord>,
    private readonly extensions: ExtensionDomainRepository,
    private readonly catalogApps: TableStore<CatalogAppRecord>,
  ) {}

  async refreshOfferPolicy(): Promise<boolean> {
    if (Date.now() - this.checkedAt < TTL_MS) return this.narrowOffers;
    try {
      const [grant, row, catalogApp] = await Promise.all([
        this.grants.findOne({ packageId: EDUBRIDGE_PACKAGE_ID }),
        this.extensions.findByName(EDUBRIDGE_EXTENSION_ROW),
        this.catalogApps.findOne({ packageId: EDUBRIDGE_PACKAGE_ID }),
      ]);
      const cfg = (row?.config ?? {}) as { capital_integration?: boolean };
      // Сужение работает только пока приложение реально установлено, активно
      // в каталоге и включена интеграция с Благоростом.
      this.narrowOffers =
        Boolean(catalogApp?.enabled) &&
        Boolean(grant) &&
        Boolean(row?.enabled) &&
        Boolean(cfg.capital_integration);
    } catch {
      this.narrowOffers = false;
    } finally {
      this.checkedAt = Date.now();
    }
    return this.narrowOffers;
  }

  async filterGrants(target: InnerDesktopGrantsFilterTarget, ctx: InnerDesktopGrantsContext): Promise<readonly string[]> {
    if (target.extensionName !== CAPITAL_EXTENSION_NAME) return target.grants;
    if (!(await this.refreshOfferPolicy())) return target.grants;
    try {
      const res = await this.catalog.callAppPort<unknown>(
        EDUBRIDGE_CAPITAL_NARROWING_PORT,
        'filterGrants',
        [target, ctx],
        undefined,
        FILTER_TIMEOUT_MS,
      );
      return Array.isArray(res) ? res.filter((g): g is string => typeof g === 'string') : target.grants;
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Сужение прав «Благороста» от «Стола образования» не получено: ${(error as Error).message}`);
      }
      return target.grants;
    }
  }

  filterPrograms(programs: readonly InnerProgramRegistration[]): readonly string[] {
    void this.refreshOfferPolicy();
    return programs.filter((p) => (this.narrowOffers ? p.extension_name !== CAPITAL_EXTENSION_NAME : true)).map((p) => p.key);
  }

  filterAgreements(agreements: readonly InnerAgreementRegistration[]): readonly string[] {
    void this.refreshOfferPolicy();
    return agreements.filter((a) => (this.narrowOffers ? a.extension_name !== CAPITAL_EXTENSION_NAME : true)).map((a) => a.id);
  }
}
