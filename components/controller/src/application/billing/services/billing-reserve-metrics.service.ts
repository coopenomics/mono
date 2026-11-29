import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import cron from 'node-cron';
import { register as globalRegistry, type Gauge } from 'prom-client';
import config from '~/config/config';
import { ensureGauge, toNumber } from '~/application/metrics/prom-metrics.utils';
import { USER_WALLET_REPOSITORY, type UserWalletRepository } from '~/domain/wallet/repositories/user-wallet.repository';
import { BillingPaymentLogService, type BillingSpending } from '~/infrastructure/billing/billing-payment-log.service';

/**
 * Биллинг-кошелёк пайщика-кооператива в леджере оператора (USER_SHARED,
 * решение @ant 2026-06-11). Имя задаёт реестр кошельков ledger2
 * (`wallets.hpp`); в контроллере другой ссылки на него нет.
 */
const BILLING_WALLET = 'w.wal.bill';

const SECONDS_PER_DAY = 86_400;

/** Запас членского кошелька одного кооператива. */
export interface BillingReserve {
  /** Остаток членского кошелька, рубли. */
  balance: number;
  /** Средний расход за сутки, рубли; 0 — за окно списаний не было. */
  dailySpend: number;
  /** На сколько суток хватит остатка; null — расхода нет, срок не определён. */
  days: number | null;
}

/**
 * Запас кошелька по фактическим списаниям окна.
 *
 * Делитель — прожитые с первой записи сутки плюс одни: кооператив тратит
 * квант в начале суток, и восемь квантов за семь неполных суток — это восемь
 * суток аренды, а не семь. Делитель не больше окна: в установившемся режиме
 * средний расход берётся ровно по окну.
 *
 * Месячная оплата подписок попадает в окно одной суммой. Сразу после первой
 * такой оплаты средний расход завышен, пока окно не наберёт месяц; это
 * сознательная цена простоты — тревога в такой день говорит правду о том, что
 * следующую оплату кошелёк не покроет.
 */
export function estimateReserve(balance: number, spending: BillingSpending | undefined, windowDays: number): BillingReserve {
  if (!spending || !(spending.spent > 0)) return { balance, dailySpend: 0, days: null };
  const spanDays = Math.min(Math.max(spending.spanSeconds, 0) / SECONDS_PER_DAY + 1, windowDays);
  const dailySpend = spending.spent / spanDays;
  return { balance, dailySpend, days: balance / dailySpend };
}

/**
 * Метрики запаса членских кошельков кооперативов на хабе.
 *
 * Зачем: тревога «кончается системный токен» смотрела на остаток AXON на
 * аккаунте кооператива, а хаб держит там 2–7 AXON и докупает квант каждые
 * сутки. Тревога горела постоянно и ничего не говорила о деньгах (Горожане,
 * 28.11.2026: 950 ₽ в кошельке, тревога «кончается»). Деньги лежат в
 * членском кошельке, расход виден в журнале платежей хаба — по ним и
 * считается, на сколько суток хватит.
 *
 * Кооператив меткой `member`: метка `coopname` уже занята целью скрейпа
 * (это сам хаб), правило Prometheus переносит `member` в `coopname`.
 *
 * Кооперативы — объединение двух списков. Строки кошелька из зеркала
 * `ledger2::userwallets` дают остаток; кооперативы со списаниями за окно
 * добавляются, даже если строки нет: контракт стирает кошелёк при нулевом
 * остатке, и без второго списка пустой кошелёк исчез бы из метрик ровно
 * тогда, когда тревога нужнее всего.
 */
@Injectable()
export class BillingReserveMetricsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingReserveMetricsService.name);
  private cronJob: cron.ScheduledTask | null = null;

  private readonly walletBalance: Gauge<string>;
  private readonly dailySpend: Gauge<string>;
  private readonly reserveDays: Gauge<string>;
  private readonly lastSuccess: Gauge<string>;

  constructor(
    @Inject(USER_WALLET_REPOSITORY) private readonly wallets: UserWalletRepository,
    private readonly paymentLog: BillingPaymentLogService,
  ) {
    this.walletBalance = ensureGauge(globalRegistry, {
      name: 'coop_billing_wallet_rub',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга, не для пайщика
      help: 'Остаток членского кошелька кооператива у оператора, рубли',
      labelNames: ['member'],
    });
    this.dailySpend = ensureGauge(globalRegistry, {
      name: 'coop_billing_daily_spend_rub',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга, не для пайщика
      help: 'Средний суточный расход членского кошелька по журналу платежей хаба, рубли',
      labelNames: ['member'],
    });
    this.reserveDays = ensureGauge(globalRegistry, {
      name: 'coop_billing_reserve_days',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга, не для пайщика
      help: 'На сколько суток хватит членского кошелька при среднем расходе; нет ряда — расхода не было',
      labelNames: ['member'],
    });
    this.lastSuccess = ensureGauge(globalRegistry, {
      name: 'coop_billing_reserve_last_success_timestamp_seconds',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга, не для пайщика
      help: 'Время последнего удачного пересчёта запаса членских кошельков',
    });
  }

  onModuleInit() {
    // Такт бака: расход меняется квантами, которые проводит этот же такт.
    if (!cron.validate(config.billing.package_cron_expression)) return;
    this.cronJob = cron.schedule(config.billing.package_cron_expression, () => {
      void this.refresh();
    });
    void this.refresh();
  }

  onModuleDestroy() {
    this.cronJob?.stop();
    this.cronJob = null;
  }

  async refresh(): Promise<void> {
    try {
      const windowDays = config.billing.reserve_window_days;
      const [rows, spending] = await Promise.all([
        this.wallets.findByWallet(config.coopname, BILLING_WALLET),
        this.paymentLog.spentByCoopname(windowDays),
      ]);

      const balances = new Map<string, number>();
      for (const row of rows) {
        if (row.username) balances.set(row.username, toNumber(row.available));
      }
      const spendingBy = new Map(spending.map((item) => [item.coopname, item]));
      const members = new Set([...balances.keys(), ...spendingBy.keys()]);

      // Сначала всё посчитано, потом сброс и запись подряд, без ожиданий:
      // скрейп между ними увидел бы пустую выдачу, и тревога погасла бы.
      // Сброс удаляет из выдачи кооператив, которого больше нет в обоих списках.
      const reserves = [...members].map((member) => ({
        member,
        reserve: estimateReserve(balances.get(member) ?? 0, spendingBy.get(member), windowDays),
      }));
      this.walletBalance.reset();
      this.dailySpend.reset();
      this.reserveDays.reset();
      for (const { member, reserve } of reserves) {
        this.walletBalance.set({ member }, reserve.balance);
        this.dailySpend.set({ member }, reserve.dailySpend);
        if (reserve.days !== null) this.reserveDays.set({ member }, reserve.days);
      }
      this.lastSuccess.set(Date.now() / 1000);
    } catch (error: any) {
      // Прежние значения остаются в выдаче; застывание видно по lastSuccess.
      this.logger.error(`Запас членских кошельков не пересчитан: ${error?.message ?? error}`);
    }
  }
}
