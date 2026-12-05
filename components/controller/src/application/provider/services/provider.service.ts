import { Injectable, Logger, Inject } from '@nestjs/common';
import { InnerAppSubscriptionStatus, type InnerAppSubscription } from '@coopenomics/innercoop';
import { DomainError, catalogAppTitle } from '@coopenomics/extension-kit';
import type { ProviderAppDTO } from '../dto/provider-app.dto';
import axios from 'axios';
import { RegistratorContract } from 'cooptypes';
import { ProviderSubscriptionDTO } from '../dto/provider-subscription.dto';
import { CurrentInstanceDTO } from '../dto/current-instance.dto';
import { CooperativeRegistryItemDTO } from '../dto/cooperative-registry-item.dto';
import { ProviderConnectionCatalogDTO } from '../dto/provider-catalog.dto';
import {
  ChangeProviderTariffResultDTO,
  ProviderBillingPeriod,
  SelectProviderTariffResultDTO,
} from '../dto/select-provider-tariff.dto';
import { CooperativeChainStatus } from '~/domain/billing/enums/billing-statuses.enum';
import { InstanceStatus } from '~/domain/instance-status.enum';
import { Client, configureClient } from '@coopenomics/provider-client';
import { config } from '~/config';
import { BLOCKCHAIN_PORT, type BlockchainPort } from '~/domain/common/ports/blockchain.port';
import { ORGANIZATION_REPOSITORY, type OrganizationRepository } from '~/domain/common/repositories/organization.repository';
import { CooperativeCharterService } from './cooperative-charter.service';
import { CooperativeCharterOutputDTO } from '../dto/cooperative-charter.output';
import { CoopPriceDTO } from '../dto/coop-price.dto';
import { t } from '~/i18n';

const listOf = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/**
 * Ответ провайдера → каталог витрины. Кривой ответ даёт пустые списки, а не
 * падение витрины. Провайдер до тарифной сетки (16.10.2026) не отдаёт tariffs
 * и annual_billing: пустая сетка и выключенная годовая оплата.
 */
function toConnectionCatalog(data: any): ProviderConnectionCatalogDTO {
  return {
    types: listOf(data.types),
    server_options: listOf(data.server_options),
    tariffs: listOf(data.tariffs),
    current_tariff: data.current_tariff ?? null,
    // Индивидуальные цены кооператива (28.10.2026): провайдер до них
    // отдаёт только прейскурант — пустой список.
    individual_prices: listOf(data.individual_prices),
    annual_billing: {
      enabled: data.annual_billing?.enabled === true,
      discount_percent: Number(data.annual_billing?.discount_percent ?? 0),
    },
  };
}

/**
 * Текст сбоя обращения к провайдеру вместе с причиной транспорта.
 *
 * fetch отвечает на любой сетевой сбой одним «fetch failed», а настоящая причина
 * (тайм-аут соединения, отказ, обрыв, имя не найдено) лежит в `cause`. Без неё в
 * журнале не отличить тайм-аут от отказа (тестнет, 20.10.2026: три запроса около
 * 06:00 не дошли до провайдера, причину установить было не по чему).
 */
function describeProviderError(error: any): string {
  const message = error?.message || String(error);
  const cause = error?.cause;
  const reason = cause ? cause.code || cause.message || String(cause) : '';
  return reason ? `${message} (${reason})` : message;
}

/** Предложение приложения у провайдера: пакет каталога, цена и период. */
export interface ProviderAppOffer {
  package_id: string;
  price: number;
  period_days: number;
  /** Пробный срок из публикации пакета, дней; 0 — оплата с первого дня. */
  trial_days: number;
  /** Название приложения из выпуска издателя (487-42); null — издатель не указал. */
  title: string | null;
  /** Короткое описание из выпуска издателя; null — издатель не указал. */
  description: string | null;
}

/**
 * Название и описание предложения провайдера (487-42). Провайдер переносит в
 * тип подписки `coopenomics.title` и поле `description` выпуска; пакет без
 * названия провайдер называет именем пакета — такое название узел не берёт.
 */
/** Причина отказа провайдера в оформлении подписки на приложение (487-55). */
export enum ProviderAppRefusal {
  NOT_OFFERED = 'notOffered',
  CATALOG_UNAVAILABLE = 'catalogUnavailable',
}

/** Коды отказа в теле ответа провайдера. */
const PROVIDER_APP_REFUSAL_CODES: Readonly<Record<string, ProviderAppRefusal>> = {
  APP_NOT_OFFERED: ProviderAppRefusal.NOT_OFFERED,
  CATALOG_UNAVAILABLE: ProviderAppRefusal.CATALOG_UNAVAILABLE,
};

/**
 * Причина отказа провайдера — по коду в теле ответа, не по статусу (487-55).
 * До 05.12.2026 ядро читало любой ответ 400 как «не предлагается каталогом»,
 * в том числе отказ проверки входа и недоступный каталог.
 *
 * Провайдер до 487-55 кода не присылал: «пакета нет» — ответ 400 с текстом
 * строкой; отказ проверки входа — 400 со списком строк.
 *
 * @returns `null` — прочий сбой, текст берётся из ответа.
 */
export function providerAppRefusalOf(error: unknown): ProviderAppRefusal | null {
  const response = (error as { response?: { status?: number; data?: { code?: unknown; message?: unknown } } } | null)?.response;
  const code = response?.data?.code;
  if (typeof code === 'string') return PROVIDER_APP_REFUSAL_CODES[code] ?? null;
  if (response?.status === 503) return ProviderAppRefusal.CATALOG_UNAVAILABLE;
  if (response?.status === 400 && typeof response.data?.message === 'string') return ProviderAppRefusal.NOT_OFFERED;
  return null;
}

export function offerCardOf(type: { catalog_package_id?: unknown; name?: unknown; description?: unknown }): {
  title: string | null;
  description: string | null;
} {
  const packageId = String(type.catalog_package_id ?? '');
  const name = typeof type.name === 'string' ? type.name.trim() : '';
  const description = typeof type.description === 'string' ? type.description.trim() : '';
  // i18n-ignore: общая строка провайдера для пакета без описания — сравнение, не текст интерфейса
  const generic = `Приложение ${packageId} из каталога приложений`;
  return {
    title: name && name !== packageId ? name : null,
    description: description && description !== generic ? description : null,
  };
}

/** Строка карточки «Приложения»: предложение и действующая подписка, если есть. */
export function toProviderApp(offer: ProviderAppOffer, subscription: ProviderAppSubscription | null): ProviderAppDTO {
  return {
    package_id: offer.package_id,
    title: catalogAppTitle(offer.package_id),
    price: offer.price,
    period_days: offer.period_days,
    trial_days: offer.trial_days,
    subscription: subscription
      ? {
          status: subscription.status,
          amount_per_period: Number(subscription.amount_per_period),
          started_at: subscription.started_at,
          expires_at: subscription.expires_at,
          is_trial: Boolean(subscription.is_trial),
          trial_ends_at: subscription.trial_ends_at ?? null,
          next_payment_due: subscription.next_payment_due ?? null,
        }
      : null,
  };
}

/** Сводка счёта кооператива у провайдера (`GET /subscriptions/billing-summary/:coopname`). */
export interface ProviderBillingSummaryWire {
  coopname: string;
  period_days: number;
  total_amount: number;
  currency: string;
  next_payment_due: string | null;
  items: Array<{
    subscription_id: number;
    subscription_type_id: number;
    subscription_type_name: string;
    status: InnerAppSubscriptionStatus;
    amount: number;
    is_free: boolean;
    is_due?: boolean;
  }>;
}

/** Подписка кооператива на приложение каталога в ответе провайдера (`/apps/:coopname/subscriptions`). */
export type ProviderAppSubscription = InnerAppSubscription & { subscription_id: number; subscription_type_id: number };

@Injectable()
export class ProviderService {
  private readonly logger = new Logger(ProviderService.name);

  constructor(
    @Inject(BLOCKCHAIN_PORT) private readonly blockchainPort: BlockchainPort,
    @Inject(ORGANIZATION_REPOSITORY) private readonly organizationRepository: OrganizationRepository,
    private readonly charters: CooperativeCharterService
  ) {
    // Проверяем наличие PROVIDER_BASE_URL
    const providerBaseUrl = config.provider_base_url;

    if (providerBaseUrl === '') {
      this.logger.warn('PROVIDER_BASE_URL не настроен - функционал провайдера недоступен');
      return;
    }

    // Получаем SERVER_SECRET для аутентификации
    const serverSecret = config.server_secret;

    // Инициализируем клиент провайдера с аутентификацией
    configureClient(providerBaseUrl, serverSecret);
  }

  /**
   * Проверяет доступность провайдера
   */
  isProviderAvailable(): boolean {
    return config.provider_base_url !== '';
  }

  /**
   * Epic 28 (форм-фактор §7): каталог витрины подключения — живой
   * GET /v1/subscription-types провайдера (Bearer, read-only). Витрина
   * степпера показывает конфигурации сервера с отпускной ценой и триалом
   * вместо хардкода; закупку и наценку провайдер наружу не отдаёт.
   */
  async getConnectionCatalog(coopname?: string): Promise<ProviderConnectionCatalogDTO> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    const token = config.provider_bearer_token;
    if (!token) {
      throw DomainError.badRequest('PROVIDER_CATALOG_TOKEN_MISSING');
    }
    try {
      const response = await axios.get(`${config.provider_base_url}/v1/subscription-types`, {
        headers: { Authorization: `Bearer ${token}` },
        params: coopname ? { coopname } : undefined,
        timeout: 10_000,
      });
      return toConnectionCatalog(response.data ?? {});
    } catch (error: any) {
      this.logger.error(`Каталог витрины провайдера недоступен: ${describeProviderError(error)}`);
      throw DomainError.badRequest('PROVIDER_CATALOG_UNAVAILABLE');
    }
  }

  /**
   * Реестр кооперативов для оператора: сводит on-chain список кооперативов
   * (registrator.coops) с данными провайдера (подписки/инстанс/биллинг по coopname).
   *
   * On-chain — источник истины по статусу кооператива (pending|active|blocked).
   * Provider — источник данных подписок; если провайдер не настроен или у кооператива
   * нет подписки, поле subscriptions остаётся пустым (кооператив всё равно в списке).
   */
  async getCooperativesRegistry(): Promise<CooperativeRegistryItemDTO[]> {
    const coops = (await this.blockchainPort.getAllRows(
      RegistratorContract.contractName.production,
      RegistratorContract.contractName.production,
      RegistratorContract.Tables.Cooperatives.tableName
    )) as RegistratorContract.Tables.Cooperatives.ICooperative[];

    const providerAvailable = this.isProviderAvailable();

    // Уставы — одним запросом на весь реестр: заявка читается вместе с
    // документом, и ходить в хранилище на каждую строку незачем.
    const charters = await this.charters.listLatestFor(
      config.coopname,
      coops.map((coop) => coop.username)
    );

    // Тариф каждой заявки — двумя запросами на весь реестр: сетка тарифов и
    // список выборов. Провайдер без сетки или недоступный — реестр без тарифов.
    const { tariffs, providerReachable } = providerAvailable
      ? await this.loadRegistryTariffs()
      : { tariffs: new Map(), providerReachable: false };

    // Витрина не ответила за сеткой — в этом обходе подписки по кооперативам не
    // спрашиваются. Иначе один отказ провайдера повторяется по числу
    // кооперативов, каждый запрос ждёт свой тайм-аут, и такт биллинга наезжает
    // на следующий (C28-97: авария provider-1 09–10.11.2026 дала 1 263 строки
    // «ошибка» вместо ~110).
    const askSubscriptions = providerAvailable && providerReachable;

    return Promise.all(
      coops.map(async (coop) => {
        const item = new CooperativeRegistryItemDTO();
        item.coopname = coop.username;
        item.name = await this.resolveOrganizationName(coop.username);
        item.announce = coop.announce;
        item.description = coop.description || undefined;
        const charter = charters.get(coop.username);
        item.charter = charter ? CooperativeCharterOutputDTO.fromDomain(charter) : undefined;
        item.status = coop.status as CooperativeChainStatus;
        item.created_at = coop.created_at;
        item.subscriptions = [];

        if (askSubscriptions) {
          try {
            item.subscriptions = await this.getUserSubscriptions(coop.username);
          } catch (error: any) {
            // Провайдер недоступен или у кооператива нет подписок — не роняем весь реестр.
            this.logger.warn(`Не удалось получить подписки провайдера для ${coop.username}: ${describeProviderError(error)}`);
          }
        }

        const selected = tariffs.get(coop.username);
        if (selected) {
          item.tariff = selected.tariff;
          item.tariff_billing_period = selected.billing_period;
        }

        item.has_provider_data = item.subscriptions.length > 0;
        return item;
      })
    );
  }

  /**
   * Выбранные кооперативами тарифы: coopname → тариф сетки и период оплаты.
   *
   * `providerReachable` — ответила ли витрина за сеткой тарифов. Сетка
   * спрашивается первой в обходе реестра, и её отказ — признак, что провайдер
   * лежит целиком: обходить кооперативы по одному после этого незачем. Отказ
   * одного списка выборов о недоступности не говорит — провайдер до тарифной
   * сетки (16.10.2026) этого адреса не знает, а подписки отдаёт. Без токена
   * витрину не спросить, и о доступности судить не по чему — подписки
   * запрашиваются, как раньше.
   */
  private async loadRegistryTariffs(): Promise<{
    tariffs: Map<string, { tariff: ProviderConnectionCatalogDTO['tariffs'][number]; billing_period: ProviderBillingPeriod }>;
    providerReachable: boolean;
  }> {
    const tariffs = new Map<string, { tariff: ProviderConnectionCatalogDTO['tariffs'][number]; billing_period: ProviderBillingPeriod }>();
    const token = config.provider_bearer_token;
    if (!token) return { tariffs, providerReachable: true };

    const [catalog, selections] = await Promise.allSettled([
      this.getConnectionCatalog(),
      axios.get(`${config.provider_base_url}/v1/subscription-types/selections`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10_000,
      }),
    ]);

    // Отказ сетки уже записан в журнал getConnectionCatalog — второй строкой
    // о том же отказе журнал не засоряем.
    if (catalog.status === 'rejected') return { tariffs, providerReachable: false };

    if (selections.status === 'rejected') {
      // Тарифы — подсказка совету, а не основа реестра: без них реестр работает.
      this.logger.warn(`Тарифы кооперативов для реестра не получены: ${describeProviderError(selections.reason)}`);
      return { tariffs, providerReachable: true };
    }

    const byCode = new Map(catalog.value.tariffs.map((tariff) => [tariff.code, tariff]));
    for (const row of listOf<{ coopname: string; tariff_code: string; billing_period: string }>(selections.value.data)) {
      const tariff = byCode.get(row.tariff_code);
      if (!tariff) continue;
      tariffs.set(row.coopname, {
        tariff,
        billing_period: row.billing_period === 'year' ? ProviderBillingPeriod.year : ProviderBillingPeriod.month,
      });
    }
    return { tariffs, providerReachable: true };
  }

  /**
   * Извлечь человеко-читаемое наименование кооператива из organization-записи
   * хранилища фабрики (short_name → full_name); если её ещё нет — undefined, и фронт
   * отрисует coopname.
   *
   * On-chain `description` в качестве запасного имени больше не годится: с
   * мастера подключения туда пишется рассказ кооператива о своей деятельности,
   * и в заголовке строки реестра он выглядел бы абзацем текста. Само описание
   * приходит отдельным полем.
   */
  private async resolveOrganizationName(username: string): Promise<string | undefined> {
    try {
      const organization = await this.organizationRepository.findByUsername(username);
      const name = organization?.short_name || organization?.full_name;
      if (name) return name;
    } catch {
      // organization ещё не зарегистрирована — имени пока нет
    }
    return undefined;
  }

  /**
   * Получить подписки пользователя по username
   */
  async getUserSubscriptions(username: string): Promise<ProviderSubscriptionDTO[]> {
    // Проверяем доступность провайдера
    if (!this.isProviderAvailable()) {
      throw DomainError.internal('PROVIDER_NOT_CONFIGURED');
    }

    this.logger.log(`Получаем подписки для пользователя: ${username}`);

    // Отказ провайдера здесь не журналируется: реестр пишет его предупреждением
    // со своим контекстом, запрос пайщика — общий фильтр ошибок GraphQL.
    // Строка-ошибка здесь дублировала предупреждение реестра на каждом
    // кооперативе (C28-97).
    const subscriptions = await Client.SubscriptionsService.subscriptionControllerGetSubscriptionsByUsername(username);

    const result: ProviderSubscriptionDTO[] = [];

    for (const subscription of subscriptions) {
      // Провайдер уже возвращает обогащенные данные
      const providerSubscription = new ProviderSubscriptionDTO(subscription);
      // Порог докупки пакета знает хаб, а не провайдер: пакетная услуга
      // платится по расходу ресурса, и без этого числа кооперативу неоткуда
      // понять, когда именно спишется следующие деньги.
      if (providerSubscription.kind === 'package') {
        providerSubscription.package_low_water_axon = config.billing.package_low_water_axon;
      }
      result.push(providerSubscription);
    }

    return result;
  }

  /**
   * Смена тарифа сервера по решению кооператива: команда уходит провайдеру
   * server-secret каналом (POST /instances/:username/change-plan). Цена
   * применяется немедленно с зачётом неиспользованного остатка, дальше идёт
   * перенос на сервер новой конфигурации — система кооператива уходит в
   * технические работы примерно на час. Даунгрейд провайдер отклоняет.
   */
  async changeHostingPlan(
    username: string,
    instanceTypeId: number,
  ): Promise<{ migration_state: string; new_price: number }> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    try {
      const response = await axios.post(
        `${config.provider_base_url}/instances/${username}/change-plan`,
        { instance_type_id: instanceTypeId },
        { headers: { 'server-secret': config.server_secret }, timeout: 30_000 },
      );
      return response.data;
    } catch (error: any) {
      const message = error?.response?.data?.message || error?.message || t('provider.hostingPlan.unknownError');
      this.logger.error(`Смена тарифа для ${username} не прошла: ${message}`);
      throw DomainError.badRequest('PROVIDER_HOSTING_PLAN_CHANGE_FAILED', { reason: message });
    }
  }

  /**
   * Индивидуальные цены услуг кооператива у провайдера (28.10.2026):
   * оператор ведёт их из реестра кооперативов. Канал — server-secret, как у
   * остальных команд оператора.
   */
  async listCoopPrices(coopname: string): Promise<CoopPriceDTO[]> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    const response = await axios.get(`${config.provider_base_url}/coop-prices/${coopname}`, {
      headers: { 'server-secret': config.server_secret },
      timeout: 10_000,
    });
    return listOf<CoopPriceDTO>(response.data);
  }

  /**
   * Назначить кооперативу цену услуги в месяц (0 — бесплатно). Провайдер
   * применяет её к витрине, новым и живым подпискам сразу.
   */
  async setCoopPrice(
    coopname: string,
    subscriptionTypeId: number,
    amountPerMonth: number,
    reason: string | null,
  ): Promise<CoopPriceDTO> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    try {
      const response = await axios.put(
        `${config.provider_base_url}/coop-prices/${coopname}/${subscriptionTypeId}`,
        { amount_per_month: amountPerMonth, reason: reason ?? undefined },
        { headers: { 'server-secret': config.server_secret }, timeout: 30_000 },
      );
      return response.data as CoopPriceDTO;
    } catch (error: any) {
      const message = error?.response?.data?.message || describeProviderError(error);
      this.logger.error(`Индивидуальная цена ${coopname} / услуга #${subscriptionTypeId} не назначена: ${message}`);
      throw DomainError.badRequest('PROVIDER_COOP_PRICE_FAILED', { reason: message });
    }
  }

  /** Снять индивидуальную цену: кооператив на общих основаниях. */
  async removeCoopPrice(coopname: string, subscriptionTypeId: number): Promise<void> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    try {
      await axios.delete(`${config.provider_base_url}/coop-prices/${coopname}/${subscriptionTypeId}`, {
        headers: { 'server-secret': config.server_secret },
        timeout: 30_000,
      });
    } catch (error: any) {
      const message = error?.response?.data?.message || describeProviderError(error);
      this.logger.error(`Индивидуальная цена ${coopname} / услуга #${subscriptionTypeId} не снята: ${message}`);
      throw DomainError.badRequest('PROVIDER_COOP_PRICE_FAILED', { reason: message });
    }
  }

  /**
   * Тариф, выбранный кооперативом в мастере подключения (тарифная сетка,
   * 16.10.2026). Уходит провайдеру тем же server-secret каналом, что и смена
   * тарифа, до заявки в цепь: провайдер по нему заказывает сервер и заводит
   * подписки. Имя кооператива берётся из сессии вызывающего.
   */
  async selectTariff(
    username: string,
    tariffCode: string,
    billingPeriod: ProviderBillingPeriod,
  ): Promise<SelectProviderTariffResultDTO> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    try {
      const response = await axios.put(
        `${config.provider_base_url}/instances/${username}/tariff`,
        { tariff_code: tariffCode, billing_period: billingPeriod },
        { headers: { 'server-secret': config.server_secret }, timeout: 10_000 },
      );
      return {
        tariff_code: response.data?.tariff_code ?? tariffCode,
        billing_period: (response.data?.billing_period as ProviderBillingPeriod) ?? billingPeriod,
      };
    } catch (error: any) {
      const message = error?.response?.data?.message || error?.message || t('provider.hostingPlan.unknownError');
      this.logger.error(`Выбор тарифа ${tariffCode} для ${username} не принят: ${message}`);
      throw DomainError.badRequest('PROVIDER_TARIFF_SELECT_FAILED', { reason: message });
    }
  }

  /**
   * Подписки кооператива на приложения каталога (487-34): строки общего счёта
   * у провайдера. Тот же server-secret канал, что и выбор тарифа.
   */
  async listAppSubscriptions(username: string): Promise<ProviderAppSubscription[]> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    const response = await axios.get(`${config.provider_base_url}/apps/${username}/subscriptions`, {
      headers: { 'server-secret': config.server_secret },
      timeout: 10_000,
    });
    return (response.data ?? []) as ProviderAppSubscription[];
  }

  /**
   * Приложения каталога, которые провайдер предлагает кооперативу: типы
   * подписок с пакетом каталога и их цена (487-34). Провайдер заводит такие
   * типы сам по списку пакетов каталога и выключает снятые.
   */
  async listAppOffers(username: string): Promise<ProviderAppOffer[]> {
    const catalog = await this.getConnectionCatalog(username);
    return (catalog.types as any[])
      .filter((type) => type?.catalog_package_id && type.is_active !== false)
      .map((type) => ({
        package_id: String(type.catalog_package_id),
        price: Number(type.price ?? 0),
        period_days: Number(type.period_days ?? 30),
        trial_days: Math.max(0, Number(type.trial_days ?? 0)),
        ...offerCardOf(type),
      }));
  }

  /**
   * Сводка счёта кооператива у провайдера: сумма за период, ближайшее
   * списание, строки. Тот же server-secret канал, что и подписки; узел
   * кооператива читает ей свою сводку только для показа — пополнение и
   * смена тарифа остаются на столе пайщика у оператора.
   */
  async getBillingSummary(username: string, periodDays = 30): Promise<ProviderBillingSummaryWire> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    const response = await axios.get(`${config.provider_base_url}/subscriptions/billing-summary/${username}`, {
      params: { period: periodDays },
      headers: { 'server-secret': config.server_secret },
      timeout: 10_000,
    });
    return response.data as ProviderBillingSummaryWire;
  }

  /**
   * Карточка «Приложения» стола подключения: предложения провайдера и
   * действующие подписки кооператива на них одним списком.
   */
  async listApps(username: string): Promise<ProviderAppDTO[]> {
    const [offers, subscriptions] = await Promise.all([
      this.listAppOffers(username),
      this.listAppSubscriptions(username),
    ]);
    const byPackage = new Map(subscriptions.map((s) => [s.package_id, s]));
    return offers.map((offer) => toProviderApp(offer, byPackage.get(offer.package_id) ?? null));
  }

  /**
   * Оформить подписку кооператива на приложение каталога. Провайдер заводит
   * строку счёта и сам передаёт подписку каталогу. Повтор возвращает
   * действующую подписку с `created = false`.
   */
  async subscribeApp(
    username: string,
    packageId: string,
  ): Promise<{ subscription: ProviderAppSubscription; created: boolean }> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    try {
      const response = await axios.post(
        `${config.provider_base_url}/apps/${username}/subscriptions`,
        { package_id: packageId },
        { headers: { 'server-secret': config.server_secret }, timeout: 15_000 },
      );
      return response.data;
    } catch (error: any) {
      const refusal = providerAppRefusalOf(error);
      if (refusal === ProviderAppRefusal.NOT_OFFERED) {
        throw DomainError.badRequest('PROVIDER_APP_NOT_OFFERED', { package_id: packageId });
      }
      if (refusal === ProviderAppRefusal.CATALOG_UNAVAILABLE) {
        throw DomainError.serviceUnavailable('PROVIDER_APPS_CATALOG_UNAVAILABLE', { package_id: packageId });
      }
      const message = error?.response?.data?.message || error?.message || t('provider.hostingPlan.unknownError');
      this.logger.error(`Подписка ${username} на ${packageId} не оформлена: ${message}`);
      throw DomainError.badRequest('PROVIDER_APP_SUBSCRIBE_FAILED', { reason: message });
    }
  }

  /** Отменить подписку кооператива на приложение: каталог закрывает доступ. */
  async cancelApp(username: string, packageId: string): Promise<ProviderAppSubscription> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    try {
      const response = await axios.delete(
        `${config.provider_base_url}/apps/${username}/subscriptions/${packageId.replace(/^@/, '')}`,
        { headers: { 'server-secret': config.server_secret }, timeout: 15_000 },
      );
      return response.data;
    } catch (error: any) {
      if (error?.response?.status === 404) {
        throw DomainError.badRequest('PROVIDER_APP_NOT_SUBSCRIBED', { package_id: packageId });
      }
      const message = error?.response?.data?.message || error?.message || t('provider.hostingPlan.unknownError');
      this.logger.error(`Подписка ${username} на ${packageId} не отменена: ${message}`);
      throw DomainError.badRequest('PROVIDER_APP_CANCEL_FAILED', { reason: message });
    }
  }

  /**
   * Смена тарифа сетки по решению кооператива: провайдер переоценивает
   * подписки с зачётом остатка и, если тарифу нужен другой сервер, запускает
   * перенос. Тот же server-secret канал, что и смена конфигурации сервера.
   */
  async changeTariff(username: string, tariffCode: string): Promise<ChangeProviderTariffResultDTO> {
    if (!this.isProviderAvailable()) {
      throw DomainError.badRequest('PROVIDER_BASE_URL_MISSING');
    }
    try {
      const response = await axios.post(
        `${config.provider_base_url}/instances/${username}/change-tariff`,
        { tariff_code: tariffCode },
        { headers: { 'server-secret': config.server_secret }, timeout: 30_000 },
      );
      return {
        migration_state: String(response.data?.migration_state ?? 'none'),
        monthly_total: Number(response.data?.monthly_total ?? 0),
        annual_total: response.data?.annual_total ?? null,
      };
    } catch (error: any) {
      const message = error?.response?.data?.message || error?.message || t('provider.hostingPlan.unknownError');
      this.logger.error(`Смена тарифа ${tariffCode} для ${username} не прошла: ${message}`);
      throw DomainError.badRequest('PROVIDER_TARIFF_CHANGE_FAILED', { reason: message });
    }
  }

  /**
   * Получить подписку по ID
   */
  async getSubscriptionById(id: number): Promise<ProviderSubscriptionDTO> {
    // Проверяем доступность провайдера
    if (!this.isProviderAvailable()) {
      throw DomainError.internal('PROVIDER_NOT_CONFIGURED');
    }

    try {
      this.logger.log(`Получаем подписку по ID: ${id}`);

      const subscription = await Client.SubscriptionsService.subscriptionControllerGetSubscriptionById(id.toString());

      // Провайдер уже возвращает обогащенные данные
      return new ProviderSubscriptionDTO(subscription);
    } catch (error: any) {
      this.logger.error(`Ошибка при получении подписки ${id}: ${describeProviderError(error)}`);
      throw error;
    }
  }

  /**
   * Получить текущий инстанс пользователя по username
   */
  async getCurrentInstance(username: string): Promise<CurrentInstanceDTO | null> {
    // Проверяем доступность провайдера
    if (!this.isProviderAvailable()) {
      throw DomainError.internal('PROVIDER_NOT_CONFIGURED');
    }

    try {
      // Получаем инстанс через provider-client
      type InstanceResponse = Awaited<ReturnType<typeof Client.InstancesService.instanceControllerGetInstance>>;
      const instance: InstanceResponse = await Client.InstancesService.instanceControllerGetInstance(username);

      if (!instance) {
        return null;
      }

      // Преобразуем данные в сокращенный DTO (без IP и username)
      const currentInstance = new CurrentInstanceDTO();
      currentInstance.status = instance.instance.status as unknown as InstanceStatus;
      currentInstance.is_valid = instance.instance.is_valid;
      currentInstance.is_delegated = instance.instance.is_delegated;
      currentInstance.blockchain_status = instance.instance.blockchain_status;
      currentInstance.progress = instance.instance.progress;
      currentInstance.domain = instance.instance.domain;
      currentInstance.title = instance.instance.title;
      currentInstance.description = instance.instance.description;
      currentInstance.image = instance.instance.image;
      // Состояние поставки, по которому фронт отличает первичную установку от
      // возврата в строй (после освобождения сервера за неоплату) и объясняет
      // пайщику, что данные вернутся из резервной копии. Типы provider-client
      // отстают от REST-ответа провайдера, поэтому поля читаются мягко.
      const raw = instance.instance as unknown as Record<string, unknown>;
      currentInstance.maintenance_mode = raw.maintenance_mode === true;
      currentInstance.is_restoring = raw.redeploy_restore === true;
      currentInstance.is_released = raw.release_state === 'done';
      // Ход установки: по доле выполненных задач стол показывает процент в
      // диапазоне плейбука, пока веха провайдера стоит на месте.
      currentInstance.playbook_step = typeof raw.playbook_step === 'number' ? raw.playbook_step : null;
      currentInstance.playbook_total_steps =
        typeof raw.playbook_total_steps === 'number' ? raw.playbook_total_steps : null;

      return currentInstance;
    } catch (error: any) {
      // Провайдер не знает этого кооператива: инстанса у него нет. Это ответ,
      // а не сбой — стол показывает подключение с начала, а не ошибку провайдера.
      if (error?.status === 404) return null;
      this.logger.error(`Ошибка при получении инстанса для ${username}: ${describeProviderError(error)}`);
      throw error;
    }
  }
}
