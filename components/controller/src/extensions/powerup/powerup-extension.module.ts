import './i18n';
import cron from 'node-cron';
import { Inject, Module, OnModuleDestroy, Optional } from '@nestjs/common';
import { BaseExtensionModule, EXTENSION_REPOSITORY, type ExtensionDomainRepository, LOG_EXTENSION_REPOSITORY, LogExtensionDomainRepository, platformSettings, DomainError } from '@coopenomics/extension-kit';
import { LOGGER_PORT, type ILoggerPort,
  CHAIN_RESOURCES_PORT,
  CHAIN_RESOURCE_SHORTAGE_EVENT,
  type ChainResourceShortagePayload,
  type IChainResourcesPort,
  PROVIDER_TARIFF_PORT,
  type IProviderTariffPort,
} from '@coopenomics/innercoop';
import { OnEvent } from '@nestjs/event-emitter';
import { TokenContract } from 'cooptypes';
import type { IDelta } from '@coopenomics/extension-kit/sync';
import type { ExtensionDomainEntity } from '@coopenomics/extension-kit';
import { z } from 'zod';
import { describeConfigField } from '@coopenomics/extension-kit';
import { t } from './i18n';
import { PowerupRights } from './powerup-rights';

// Символ и точность системного токена — свойство контура, а не расширения:
// расширение обязано подставлять их в суммы пополнения ровно такими, какими их
// понимает цепь. Настройки задаёт composition root до загрузки расширений.
const { rootSymbol, rootPrecision } = platformSettings().blockchain;

// Дефолтные параметры конфигурации
export const defaultConfig = {
  dailyPackageSize: 5,
  systemSymbol: rootSymbol,
  systemPrecision: rootPrecision,
  thresholds: {
    cpu: 70, // Процент использования (0-100)
    net: 70,
    ram: 70,
  },
  lastDailyReplenishmentDate: '',
};

// Определение Zod-схемы
export const Schema = z.object({
  dailyPackageSize: z
    .number()
    .default(defaultConfig.dailyPackageSize)
    .describe(
      describeConfigField({
        label: t('powerup.settings.minQuotaCostLabel'),
        note: t('powerup.settings.minQuotaCostNote', { symbol: defaultConfig.systemSymbol }),
        rules: ['val > 0'],
        prepend: defaultConfig.systemSymbol,
      })
    ),
  thresholds: z
    .object({
      cpu: z
        .number()
        .min(0)
        .max(100)
        .default(defaultConfig.thresholds.cpu)
        .describe(
          describeConfigField({
            label: t('powerup.settings.cpuThresholdLabel'),
            note: t('powerup.settings.cpuThresholdNote'),
            append: '%',
            rules: ['val >= 0', 'val <= 100'],
          })
        ),
      net: z
        .number()
        .min(0)
        .max(100)
        .default(defaultConfig.thresholds.net)
        .describe(
          describeConfigField({
            label: t('powerup.settings.netThresholdLabel'),
            note: t('powerup.settings.netThresholdNote'),
            append: '%',
            rules: ['val >= 0', 'val <= 100'],
          })
        ),
      ram: z
        .number()
        .min(0)
        .max(100)
        .default(defaultConfig.thresholds.ram)
        .describe(
          describeConfigField({
            label: t('powerup.settings.ramThresholdLabel'),
            note: t('powerup.settings.ramThresholdNote'),
            append: '%',
            rules: ['val >= 0', 'val <= 100'],
          })
        ),
    })
    .default(defaultConfig.thresholds)
    .describe(
      describeConfigField({
        label: t('powerup.settings.thresholdsGroupLabel'),
        note: t('powerup.settings.thresholdsGroupNote'),
      })
    ),
  lastDailyReplenishmentDate: z
    .string()
    .default(defaultConfig.lastDailyReplenishmentDate)
    .describe(
      // i18n-ignore: поле конфигурации visible:false — не отображается пайщику/админу
      describeConfigField({ label: 'Дата последнего ежедневного пополнения', visible: false, minLength: 10, maxLength: 10 })
    ),
  systemPrecision: z
    .number()
    .default(defaultConfig.systemPrecision)
    // i18n-ignore: поле конфигурации visible:false — не отображается пайщику/админу
    .describe(describeConfigField({ label: 'Точность системного утилити-токена', visible: false })),
  systemSymbol: z
    .string()
    .default(defaultConfig.systemSymbol)
    .describe(
      // i18n-ignore: поле конфигурации visible:false — не отображается пайщику/админу
      describeConfigField({ label: 'Символ системного утилити-токена', visible: false, minLength: 3, maxLength: 5, maxRows: 4 })
    ),
});

// Автоматическое создание типа IConfig на основе Zod-схемы
export type IConfig = z.infer<typeof Schema>;

export interface ILog {
  type: 'daily' | 'now';
  amount: string;
  /**
   * Идентификатор транзакции пополнения. Журнал аренды ведётся по факту: запись
   * появляется только тогда, когда цепь приняла транзакцию, и по этому
   * идентификатору пополнение можно найти в цепи.
   */
  trx_id?: string;
  resources: {
    username: string;
    ram_usage: any;
    ram_quota: any;
    net_limit: any;
    cpu_limit: any;
  };
}

/** Событие разбора цепи: изменилась строка остатка токена аккаунта. */
const TOKEN_BALANCE_DELTA_EVENT = `delta::${TokenContract.contractName.production}::${TokenContract.Tables.AccountBalance.tableName}`;
/** Оператора о пустом баке узел просит не чаще этого промежутка, мс. */
const OPERATOR_REQUEST_MIN_INTERVAL_MS = 60 * 1000;

/** С какой паузы начинается отход после первого отказа пополнения. */
const RETRY_BACKOFF_START_MS = 5 * 60 * 1000;
/** Дальше пауза удваивается, но не растёт больше часа. */
const RETRY_BACKOFF_MAX_MS = 60 * 60 * 1000;

export class PowerupExtension extends BaseExtensionModule implements OnModuleDestroy {
  private dailyCronJob: cron.ScheduledTask | null = null;
  private resourceCronJob: cron.ScheduledTask | null = null;

  /**
   * Отход после отказа пополнения. Проверка ресурсов идёт каждую минуту, и
   * пока причина отказа не устранена (нет системного токена, ассерт цепи),
   * минутный цикл бьётся в ту же стену: за двое суток инцидента 16.09.2026
   * набралось 3 235 одинаковых отказов. Пауза растёт вдвое с каждой неудачей,
   * а первая ошибка серии пишется уровнем `error` — чтобы её было видно.
   */
  private failureStreak = 0;
  private nextAttemptAt = 0;

  /** Аренда по порогу или по нехватке в работе: второй вызов ждёт ту же аренду. */
  private rentInFlight: Promise<boolean> | null = null;
  /** Когда узел последний раз просил оператора пополнить бак. */
  private operatorAskedAt = 0;

  constructor(
    @Inject(EXTENSION_REPOSITORY) private readonly extensionRepository: ExtensionDomainRepository<IConfig>,
    @Inject(LOG_EXTENSION_REPOSITORY) private readonly logExtensionRepository: LogExtensionDomainRepository<ILog>,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort,
    @Inject(CHAIN_RESOURCES_PORT) private readonly blockchainPort: IChainResourcesPort,
    @Optional() @Inject(PROVIDER_TARIFF_PORT) private readonly tariffPort?: IProviderTariffPort
  ) {
    super();
    this.logger.setContext(PowerupExtension.name);
  }

  name = 'powerup';
  extension!: ExtensionDomainEntity<IConfig>;

  public configSchemas = Schema;
  public defaultConfig = defaultConfig;

  async initialize() {
    const extensionData = await this.extensionRepository.findByName(this.name);
    if (!extensionData) throw DomainError.internal('POWERUP_CONFIG_NOT_FOUND');

    this.extension = extensionData;

    // Проверяем, было ли ежедневное пополнение в последние 24 часа
    const lastDate = this.extension.config.lastDailyReplenishmentDate
      ? new Date(this.extension.config.lastDailyReplenishmentDate)
      : null;

    const now = new Date();

    if (lastDate) {
      const diffInHours = Math.abs(now.getTime() - lastDate.getTime()) / 36e5; // Разница во времени в часах
      if (diffInHours >= 24) {
        await this.runDailyTask();
      }
    } else {
      await this.runDailyTask();
    }

    // Регистрация cron-задачи для ежедневного пополнения
    // Кроны на UTC, чтобы суточная отсечка не зависела от локального времени сервера;
    // отклонённый промис ловится, иначе node-cron молча теряет ошибку.
    this.dailyCronJob = cron.schedule(
      '0 0 * * *',
      () => {
        void this.runDailyTask().catch((err) =>
          this.logger.error('PowerupExtension: daily-cron fail', err as Error),
        );
      },
      { timezone: 'UTC' },
    );

    // Регистрация cron-задачи для проверки ресурсов каждую минуту
    this.resourceCronJob = cron.schedule(
      '* * * * *',
      () => {
        void this.runTask().catch((err) =>
          this.logger.error('PowerupExtension: resource-cron fail', err as Error),
        );
      },
      { timezone: 'UTC' },
    );
  }

  onModuleDestroy() {
    if (this.dailyCronJob) {
      this.dailyCronJob.stop();
      this.dailyCronJob = null;
      this.logger.info('node-cron задача ежедневного пополнения остановлена');
    }

    if (this.resourceCronJob) {
      this.resourceCronJob.stop();
      this.resourceCronJob = null;
      this.logger.info('node-cron задача проверки ресурсов остановлена');
    }
  }

  private getQuantity(amount: number): string {
    return `${amount.toFixed(this.extension.config.systemPrecision)} ${this.extension.config.systemSymbol}`;
  }

  /**
   * Суточная аренда: D тарифа у провайдера (объём месяца / число дней месяца,
   * @ant 17.10.2026), чтобы бак AXON опустел ровно к дате оплаты. Без тарифа
   * или без ответа провайдера — настройка расширения, как раньше.
   */
  private async dailyAmount(username: string): Promise<number> {
    const fallback = this.extension.config.dailyPackageSize;
    if (!this.tariffPort) return fallback;
    const tariff = await this.tariffPort.currentTariff(username);
    if (!tariff || !Number.isFinite(tariff.daily_axon) || tariff.daily_axon <= 0) return fallback;
    return tariff.daily_axon;
  }

  // Ежедневная задача пополнения
  private async runDailyTask() {
    let quantity = this.getQuantity(this.extension.config.dailyPackageSize);

    try {
      // Получаем имя пользователя из окружения или другой конфигурации
      const username = platformSettings().coopname;
      quantity = this.getQuantity(await this.dailyAmount(username));
      const account = await this.blockchainPort.getAccount(username);

      if (!account) {
        throw DomainError.notFound('POWERUP_ACCOUNT_NOT_FOUND');
      }

      const trx_id = await this.blockchainPort.powerUp(username, quantity);
      this.onReplenishmentSucceeded();

      // Дата последнего пополнения ставится только после того, как цепь приняла
      // транзакцию: иначе отказ выглядел бы выполненным пополнением и сутки
      // никто бы не повторил попытку.
      //
      // read-modify-write по СВЕЖЕМУ config: daily-cron держит in-memory снимок
      // `this.extension` с момента boot, а update() заменяет весь config JSONB
      // целиком. Перезапись устаревшего снимка стёрла бы поля, записанные за
      // сутки другими сервисами (онбординг и т.п.). Берём актуальный config и
      // трогаем только lastDailyReplenishmentDate.
      const fresh = await this.extensionRepository.findByName(this.name);
      const nextConfig = {
        ...(fresh?.config ?? this.extension.config),
        lastDailyReplenishmentDate: new Date().toISOString(),
      };
      await this.extensionRepository.update({ name: this.name, config: nextConfig });
      this.extension = { ...this.extension, config: nextConfig };

      // Ресурсы читаем после пополнения — в журнале должно стоять то состояние,
      // к которому пополнение привело, а не то, что было до него.
      const updatedAccount = (await this.blockchainPort.getAccount(username)) ?? account;

      await this.log({
        type: 'daily',
        amount: quantity,
        trx_id,
        resources: {
          username: updatedAccount.account_name,
          ram_usage: updatedAccount.ram_usage,
          ram_quota: updatedAccount.ram_quota,
          net_limit: updatedAccount.net_limit,
          cpu_limit: updatedAccount.cpu_limit,
        },
      });
    } catch (error) {
      this.onReplenishmentFailed(t('powerup.replenishment.kind.daily'), error);
    }
  }

  private async log(action: ILog) {
    await this.logExtensionRepository.push(this.name, action);
  }

  /**
   * Пополнение прошло: серия отказов закончилась, следующая проверка ресурсов
   * идёт по обычному расписанию.
   */
  private onReplenishmentSucceeded() {
    if (this.failureStreak > 0) {
      this.logger.info(`Пополнение ресурсов прошло после ${this.failureStreak} неудачных попыток`);
    }
    this.failureStreak = 0;
    this.nextAttemptAt = 0;
  }

  /**
   * Пополнение не прошло: записи в журнал аренды не будет, а следующая попытка
   * отодвигается — пока причина не устранена, повтор каждую минуту ничего не
   * меняет и только засыпает журнал одинаковыми строками.
   */
  private onReplenishmentFailed(what: string, error: unknown) {
    this.failureStreak += 1;
    const backoffMs = Math.min(RETRY_BACKOFF_START_MS * 2 ** (this.failureStreak - 1), RETRY_BACKOFF_MAX_MS);
    this.nextAttemptAt = Date.now() + backoffMs;

    const message = t('powerup.replenishment.failureMessage', { what, attempt: this.failureStreak, minutes: Math.round(backoffMs / 60000) });

    const errText = error instanceof Error ? error.message : String(error);
    const isEmptyTank = /\boverdrawn balance\b/i.test(errText);

    // Пустой бак AXON (`overdrawn balance`) — ожидаемое состояние при нулевом
    // балансе: пишем warn без уровня error, чтобы не шуметь в логах.
    // Для остальных отказов первый отказ серии заметный (`error`), повторы — `warn`.
    if (this.failureStreak === 1 && !isEmptyTank) {
      this.logger.error(message, error instanceof Error ? error : String(error));
    } else {
      this.logger.warn(`${message}: ${errText}`);
    }
  }

  // Задача проверки и пополнения ресурсов
  private async runTask() {
    // Отход после отказа: пока пауза не вышла, цепь не трогаем.
    if (this.nextAttemptAt > Date.now()) return;

    try {
      // Получаем имя пользователя из окружения или другой конфигурации
      const username = platformSettings().coopname;

      const account = await this.blockchainPort.getAccount(username);

      if (!account) {
        throw DomainError.notFound('POWERUP_ACCOUNT_NOT_FOUND');
      }

      // Получаем текущие значения квот
      const cpuLimit = account.cpu_limit;
      const netLimit = account.net_limit;
      const ramQuota = account.ram_quota;
      const ramUsage = account.ram_usage;

      // Вычисляем проценты использования
      const cpuUsed = parseFloat(String(cpuLimit.used));
      const cpuMax = parseFloat(String(cpuLimit.max));
      const cpuUsagePercent = cpuMax > 0 ? (cpuUsed / cpuMax) * 100 : 0;

      const netUsed = parseFloat(String(netLimit.used));
      const netMax = parseFloat(String(netLimit.max));
      const netUsagePercent = netMax > 0 ? (netUsed / netMax) * 100 : 0;

      const ramUsagePercent = ramQuota > 0 ? (ramUsage / ramQuota) * 100 : 0;

      // Проверяем пороги и пополняем при необходимости
      let needPowerUp = false;

      if (cpuUsagePercent >= this.extension.config.thresholds.cpu) {
        needPowerUp = true;
      }

      if (netUsagePercent >= this.extension.config.thresholds.net) {
        needPowerUp = true;
      }

      if (ramUsagePercent >= this.extension.config.thresholds.ram) {
        needPowerUp = true;
      }

      if (needPowerUp) await this.rentNow(username);
    } catch (error) {
      this.onReplenishmentFailed(t('powerup.replenishment.kind.manual'), error);
    }
  }

  /**
   * Аренда ресурсов на сумму суточного пакета — сейчас. Общая для плановой
   * проверки порогов и для аренды по нехватке; одновременные вызовы ждут одну
   * аренду. `true` — цепь приняла транзакцию аренды.
   *
   * Отказ аренды чаще всего значит пустой бак AXON, поэтому узел сразу просит
   * оператора пополнить бак и не ждёт его планового такта.
   */
  private rentNow(username: string): Promise<boolean> {
    if (this.rentInFlight) return this.rentInFlight;
    this.rentInFlight = (async () => {
      try {
        const quantity = this.getQuantity(this.extension.config.dailyPackageSize);
        const trx_id = await this.blockchainPort.powerUp(username, quantity);
        this.onReplenishmentSucceeded();

        // Журнал аренды ведётся по факту: строка есть только после того, как
        // цепь приняла транзакцию; ресурсы читаются после аренды.
        const updatedAccount = await this.blockchainPort.getAccount(username);
        if (!updatedAccount) throw DomainError.notFound('POWERUP_ACCOUNT_NOT_FOUND');
        await this.log({
          type: 'now',
          amount: quantity,
          trx_id,
          resources: {
            username: updatedAccount.account_name,
            ram_usage: updatedAccount.ram_usage,
            ram_quota: updatedAccount.ram_quota,
            net_limit: updatedAccount.net_limit,
            cpu_limit: updatedAccount.cpu_limit,
          },
        });
        return true;
      } catch (error) {
        this.onReplenishmentFailed(t('powerup.replenishment.kind.manual'), error);
        this.askOperatorForTank(username);
        return false;
      }
    })().finally(() => {
      this.rentInFlight = null;
    });
    return this.rentInFlight;
  }

  /**
   * Попросить оператора пополнить бак AXON (28.11.2026). Узел не ждёт ответа:
   * оператор сверяет остаток по цепи сам, а пополненный бак узел увидит по
   * изменению своего остатка (`onOwnBalanceChanged`) и арендует ресурсы сразу.
   * Раньше кооператив с пустым баком ждал планового такта оператора.
   */
  private askOperatorForTank(username: string): void {
    if (Date.now() - this.operatorAskedAt < OPERATOR_REQUEST_MIN_INTERVAL_MS) return;
    this.operatorAskedAt = Date.now();
    void this.blockchainPort
      .requestTankTopup()
      .then((topped) => {
        if (topped) this.logger.info(`Оператор пополнил бак AXON кооператива ${username} по запросу узла`);
      })
      .catch((err: unknown) => this.logger.warn(`Запрос оператору о баке не прошёл: ${String(err)}`));
  }

  /**
   * Транзакция узла получила отказ по ресурсам аккаунта: ядро ждёт ответа и
   * повторяет транзакцию, если ресурсы арендованы. Пока идёт пауза после
   * отказов аренды, новая аренда не начинается: причина отказа прежняя.
   */
  @OnEvent(CHAIN_RESOURCE_SHORTAGE_EVENT)
  async onResourceShortage(payload: ChainResourceShortagePayload): Promise<boolean> {
    const username = platformSettings().coopname;
    if (!this.extension || payload.account !== username) return false;
    if (this.nextAttemptAt > Date.now()) return false;
    this.logger.info(`Аренда ресурсов по нехватке (${payload.kind}): ${payload.reason}`);
    return this.rentNow(username);
  }

  /**
   * Остаток AXON кооператива изменился. Бак пополнен, а узел стоит в паузе
   * после отказов аренды — пауза снимается, аренда идёт сразу. Разбор цепи
   * ждёт слушателей дельты, поэтому аренда запускается без ожидания.
   */
  @OnEvent(TOKEN_BALANCE_DELTA_EVENT)
  onOwnBalanceChanged(delta: IDelta): void {
    if (!this.extension || this.failureStreak === 0) return;
    if (delta.scope !== platformSettings().coopname || delta.present === false) return;
    const raw = String((delta.value as { balance?: unknown } | undefined)?.balance ?? '');
    if (!raw.endsWith(` ${this.extension.config.systemSymbol}`)) return;
    if (!(Number.parseFloat(raw) >= this.extension.config.dailyPackageSize)) return;
    this.logger.info(`Бак AXON пополнен (${raw}) — пауза аренды снята`);
    this.failureStreak = 0;
    this.nextAttemptAt = 0;
    void this.runTask().catch((err) => this.logger.error('PowerupExtension: аренда после пополнения бака не прошла', err as Error));
  }
}

@Module({
  providers: [PowerupExtension, PowerupRights], // расширение и описание прав страниц его стола
  exports: [PowerupExtension], // Экспортируем его для доступа в других модулях
})
export class PowerupExtensionModule {
  constructor(public readonly powerupExtension: PowerupExtension) {}

  async initialize() {
    await this.powerupExtension.initialize();
  }
}
