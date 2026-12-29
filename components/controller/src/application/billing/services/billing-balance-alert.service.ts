import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import cron from 'node-cron';
import { sql } from 'kysely';
import { Workflows } from '@coopenomics/notifications';
import config from '~/config/config';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { USER_WALLET_REPOSITORY, type UserWalletRepository } from '~/domain/wallet/repositories/user-wallet.repository';
import { BillingPaymentLogService, type BillingSpending } from '~/infrastructure/billing/billing-payment-log.service';
import { BillingProviderClient } from '~/infrastructure/billing/billing-provider.client';
import { ProviderService } from '~/application/provider/services/provider.service';
import { CooperativeChainStatus, ProviderPackageInvoiceStatus } from '~/domain/billing/enums/billing-statuses.enum';
import { NotificationSenderService } from '~/application/notification/services/notification-sender.service';
import { BILLING_WALLET, MIN_QUANT_RUB, type BillingBalanceAlertPort } from '~/domain/billing/billing.constants';
import { estimateReserve } from './billing-reserve-metrics.service';
import { isOfficialCoopName } from '~/shared/utils/coop-display-name.util';

export { MIN_QUANT_RUB };

/** Базовый суточный расход документооборота (1 квант аренды ресурсов в сутки). */
export const MIN_DAILY_DOCFLOW_RUB = 50;

/** Порог заблаговременного предупреждения, суток. */
export const LOW_RESERVE_DAYS = 3;

/** Расписание суточной проверки: 07:30 UTC (10:30 МСК). */
const DAILY_CHECK_CRON = '30 7 * * *';

/**
 * Заведомо высокий остаток AXON для проверки освобождения у провайдера:
 * освобождённому кооперативу провайдер вернёт `NO_PACKAGE`, платному — `NOT_DUE`
 * (или уже существующий `PENDING`) без создания нового счёта.
 */
const EXEMPT_PROBE_BALANCE_AXON = 1_000_000;

export type BillingBalanceAlertLevel = 'ok' | 'low' | 'depleted';

export interface BalanceAlertVerdict {
  level: BillingBalanceAlertLevel;
  balanceRub: number;
  dailySpendRub: number;
  daysLeft: number;
}

/**
 * Оценка остатка кошелька членских взносов для оплаты документооборота:
 * - `< 50 ₽` → `depleted` (недостаточно на очередное пополнение ресурса);
 * - `≥ 50 ₽` и `остаток / суточный расход ≤ 3 дней` → `low`;
 * - иначе → `ok`.
 *
 * Суточный расход берётся из фактических списаний `converttoaxn` за окно, но
 * не ниже базового минимума 50 ₽/сутки (5 AXON).
 */
export function evaluateBalanceAlert(
  balanceRub: number,
  spending: BillingSpending | undefined,
  windowDays: number,
): BalanceAlertVerdict {
  const safeBalance = Number.isFinite(balanceRub) && balanceRub > 0 ? balanceRub : 0;
  const reserve = estimateReserve(safeBalance, spending, windowDays);
  const dailySpendRub = Math.max(reserve.dailySpend, MIN_DAILY_DOCFLOW_RUB);

  if (safeBalance + 1e-6 < MIN_QUANT_RUB) {
    return { level: 'depleted', balanceRub: safeBalance, dailySpendRub, daysLeft: 0 };
  }

  const rawDays = safeBalance / dailySpendRub;
  if (rawDays <= LOW_RESERVE_DAYS + 1e-6) {
    return {
      level: 'low',
      balanceRub: safeBalance,
      dailySpendRub,
      daysLeft: Math.max(1, Math.floor(rawDays + 1e-6)),
    };
  }

  return {
    level: 'ok',
    balanceRub: safeBalance,
    dailySpendRub,
    daysLeft: Math.floor(rawDays),
  };
}

/** Форматирование рублёвого остатка для текста уведомления (`1 300`, `45`, `12,5`). */
export function formatBalanceRub(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? amount : 0;
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
    .format(safe)
    .replace(/\u00a0|\u202f/g, ' ');
}

/** Ссылка на экран кошелька членских взносов кооператива у оператора. */
export function buildBillingWalletUrl(frontendUrl: string, operatorCoopname: string): string {
  const base = frontendUrl.replace(/\/+$/, '');
  return `${base}/${operatorCoopname}/connect/overview`;
}

/**
 * Уведомления кооперативам о низком остатке кошелька членских взносов для
 * оплаты документооборота (за 3 дня и при падении ниже 50 ₽).
 *
 * Дедупликация живёт в таблице `billing_balance_alerts`: на один цикл снижения
 * баланса отправляется максимум по одному уведомлению каждого уровня (`low` и
 * `depleted`). После пополнения кошелька выше порога отметка удаляется.
 */
@Injectable()
export class BillingBalanceAlertService implements OnModuleInit, OnModuleDestroy, BillingBalanceAlertPort {
  private readonly logger = new Logger(BillingBalanceAlertService.name);
  private cronJob: cron.ScheduledTask | null = null;
  private running = false;

  constructor(
    @Inject(KYSELY) private readonly db: Database,
    @Inject(USER_WALLET_REPOSITORY) private readonly wallets: UserWalletRepository,
    private readonly paymentLog: BillingPaymentLogService,
    private readonly providerClient: BillingProviderClient,
    private readonly providerService: ProviderService,
    private readonly notifications: NotificationSenderService,
  ) {}

  onModuleInit() {
    if (!this.providerClient.isConfigured()) {
      this.logger.warn('BillingBalanceAlertService: PROVIDER_BASE_URL не задан — проверка остатков не запущена');
      return;
    }
    this.cronJob = cron.schedule(
      DAILY_CHECK_CRON,
      () => {
        void this.checkAll();
      },
      { timezone: 'UTC' },
    );
    this.logger.log(`BillingBalanceAlertService запущен (cron="${DAILY_CHECK_CRON}" UTC)`);
  }

  onModuleDestroy() {
    this.cronJob?.stop();
    this.cronJob = null;
  }

  /** Суточный обход всех активных кооперативов: проверка обоих порогов и сброс после пополнения. */
  async checkAll(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const windowDays = config.billing.reserve_window_days;
      const [registry, walletRows, spendingRows, alertRows] = await Promise.all([
        this.providerService.getCooperativesRegistry(),
        this.wallets.findByWallet(config.coopname, BILLING_WALLET),
        this.paymentLog.docflowSpentByCoopname(windowDays),
        this.db.selectFrom('billing_balance_alerts').selectAll().execute(),
      ]);

      const balances = new Map<string, number>();
      for (const row of walletRows) {
        if (row.username) {
          const parsed = Number.parseFloat(row.available ?? '0');
          if (Number.isFinite(parsed)) balances.set(row.username, parsed);
        }
      }
      const spendingBy = new Map(spendingRows.map((s) => [s.coopname, s]));
      const existingBy = new Map(alertRows.map((a) => [a.coopname, a.last_level]));

      const activeCoops = registry.filter(
        (c) => c.status === CooperativeChainStatus.ACTIVE && c.coopname !== config.coopname,
      );

      for (const coop of activeCoops) {
        try {
          const balanceRub = balances.get(coop.coopname) ?? 0;
          const verdict = evaluateBalanceAlert(balanceRub, spendingBy.get(coop.coopname), windowDays);
          const existingLevel = existingBy.get(coop.coopname) ?? null;

          if (verdict.level === 'ok') {
            if (existingLevel) {
              await this.clearAlert(coop.coopname);
            }
            continue;
          }

          if (verdict.level === 'low' && existingLevel != null) continue;
          if (verdict.level === 'depleted' && existingLevel === 'depleted') continue;

          if (!(await this.hasPaidDocflow(coop.coopname))) {
            if (existingLevel) await this.clearAlert(coop.coopname);
            continue;
          }

          const coopDisplayName = isOfficialCoopName(coop.name, coop.coopname) ? coop.name.trim() : '';
          await this.sendAndRecord(coop.coopname, coopDisplayName, verdict);
        } catch (err: any) {
          this.logger.error(
            `BillingBalanceAlertService: ошибка проверки ${coop.coopname}: ${err?.message ?? err}`,
          );
        }
      }
    } catch (err: any) {
      this.logger.error(`BillingBalanceAlertService: суточный обход не выполнен: ${err?.message ?? err}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * Немедленная отправка срочного уведомления при отказе списания кванта из-за
   * остатка `< 50 ₽`: провайдер уже подтвердил платный документооборот, выписав
   * `PENDING`-счёт. Дедупликация защищает от повторной отправки.
   */
  async notifyDepletedNow(coopname: string, balanceRub: number): Promise<void> {
    if (!coopname || coopname === config.coopname) return;
    const existing = await this.db
      .selectFrom('billing_balance_alerts')
      .select('last_level')
      .where('coopname', '=', coopname)
      .executeTakeFirst();
    if (existing?.last_level === 'depleted') return;

    const coopName = await this.resolveCoopName(coopname);
    const verdict: BalanceAlertVerdict = {
      level: 'depleted',
      balanceRub: Math.max(0, Number.isFinite(balanceRub) ? balanceRub : 0),
      dailySpendRub: MIN_DAILY_DOCFLOW_RUB,
      daysLeft: 0,
    };
    await this.sendAndRecord(coopname, coopName, verdict);
  }

  private async hasPaidDocflow(coopname: string): Promise<boolean> {
    const probe = await this.providerClient.createPackageInvoice(coopname, EXEMPT_PROBE_BALANCE_AXON);
    return probe.status !== ProviderPackageInvoiceStatus.NO_PACKAGE;
  }

  private async resolveCoopName(coopname: string): Promise<string> {
    try {
      const registry = await this.providerService.getCooperativesRegistry();
      const found = registry.find((c) => c.coopname === coopname);
      return isOfficialCoopName(found?.name, coopname) ? found.name.trim() : '';
    } catch {
      return '';
    }
  }

  private async sendAndRecord(
    coopname: string,
    coopName: string,
    verdict: BalanceAlertVerdict,
  ): Promise<void> {
    const walletUrl = buildBillingWalletUrl(config.frontend_url, config.coopname);
    const balance = formatBalanceRub(verdict.balanceRub);

    if (verdict.level === 'low') {
      const payload: Workflows.BillingBalanceLow.IPayload = {
        coopName,
        balance,
        daysLeft: verdict.daysLeft,
        walletUrl,
      };
      await this.notifications.sendNotificationToUser(coopname, Workflows.BillingBalanceLow.id, payload);
    } else if (verdict.level === 'depleted') {
      const payload: Workflows.BillingBalanceDepleted.IPayload = {
        coopName,
        balance,
        walletUrl,
      };
      await this.notifications.sendNotificationToUser(coopname, Workflows.BillingBalanceDepleted.id, payload);
    } else {
      return;
    }

    await this.db
      .insertInto('billing_balance_alerts')
      .values({
        coopname,
        last_level: verdict.level,
      })
      .onConflict((oc) =>
        oc.column('coopname').doUpdateSet({
          last_level: verdict.level,
          last_notified_at: sql`now()`,
          updated_at: sql`now()`,
        }),
      )
      .execute();

    this.logger.log(
      `BillingBalanceAlertService: отправлено уведомление ${verdict.level} кооперативу ${coopname} (остаток ${balance} ₽, запас ${verdict.daysLeft} дн.)`,
    );
  }

  private async clearAlert(coopname: string): Promise<void> {
    await this.db.deleteFrom('billing_balance_alerts').where('coopname', '=', coopname).execute();
  }
}
