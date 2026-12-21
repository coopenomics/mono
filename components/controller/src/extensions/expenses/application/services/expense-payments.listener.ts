import { EXPENSES_PROPOSAL_STORE, EXPENSES_REQUISITE_SNAPSHOT_STORE } from '../../infrastructure/database/expenses-stores';
import { generateUniqueHash, QuantityUtils, type TableStore } from '@coopenomics/extension-kit';
import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { type ILoggerPort, type InnerPayment, type InnerPaymentDraft, type IPaymentPort, LOGGER_PORT, PAYMENT_PORT, PaymentDirection, PaymentStatus, PaymentType } from '@coopenomics/innercoop';
import { ExpenseProposalDomainEntity } from '../../domain/entities/expense-proposal.entity';
import { ExpenseProposalStatus } from '../../domain/enums/expense-proposal-status.enum';
import { ExpenseProposalRecord } from '../../infrastructure/entities/expense-proposal.record';
import { ExpenseProposalMapper } from '../../infrastructure/mappers/expense-proposal.mapper';
import { ExpenseRequisiteSnapshotRecord } from '../../infrastructure/entities/expense-requisite-snapshot.record';
import { advancePaymentMemo, advanceReturnMemo, EXPENSES_CHASSIS_CONFIG } from '../../domain/expenses-chassis.config';
import { ExpenseRequisiteSnapshotsService } from './expense-requisite-snapshots.service';

/** Зеркало ExpenseDomain::RecipientType контракта expense. */
const RECIPIENT_ORG = 2;

/**
 * Заводит исходящие платежи в реестр платежей после авторизации СЗ советом.
 *
 * Подписан на `entitysynced::expense::proposals` (после save зеркала в PG).
 * При переходе СЗ в AUTHORIZED создаёт по одному OUTGOING-платежу на каждую
 * позицию расхода: реквизиты и назначение платежа берутся из снимка
 * `expense_requisite_snapshots` (зафиксирован при создании СЗ) и НЕ проходят
 * через блокчейн — это персональные данные. Кассир видит платёж в реестре
 * (PENDING), подтверждает оплату — gateway.interactor по типу EXPENSE проводит
 * on-chain `expense::payexp` (см. processOutgoingPayment).
 *
 * Идемпотентность: hash платежа = item_hash; повторный sync (replay/форк)
 * платежей-дублей не создаёт.
 *
 * OnApplicationBootstrap — heal для AUTHORIZED СЗ без платежей (в т.ч. после бага
 * `if (entity.id)` / id=0, когда listener не видел items) и автодополнение
 * ГОСТ QR-кодов для ожидающих возвратов аванса. Запуск именно на этапе
 * `onApplicationBootstrap` обязателен: хранилище фабрики документов
 * (`GeneratorInfrastructureService`) подключается в `onModuleInit`, и при
 * вызове `paymentMethods.list` из `onModuleInit` оно ещё не инициализировано.
 */
/**
 * Реквизиты получателя для реестра кассира. Для пайщика — снимок данных
 * платёжного метода (банк/СБП — рендерится в реестре как обычные реквизиты).
 * Для организации — имя получателя и реквизиты СТРОКОЙ из снимка: у контрагента
 * из реестра `snapshot.data` хранит карточку с реквизитами-объектом, и реестр
 * кассира печатал его как «[object Object]» без имени получателя (598-63).
 */
function recipientPaymentData(
  snapshot: { recipient?: string | null; requisites?: string | null; data?: Record<string, unknown> | null },
  isOrganization: boolean
): Record<string, unknown> {
  const free = { recipient_name: snapshot.recipient, requisites: snapshot.requisites };
  if (!isOrganization) return snapshot.data ?? free;
  const counterpartyId = snapshot.data?.counterparty_id;
  return counterpartyId != null ? { ...free, counterparty_id: counterpartyId } : free;
}

function buildQrPaymentDetails(payment: InnerPayment, qrInvoice: string) {
  const amountStr = Number(payment.quantity).toFixed(2);
  const existing = Object.fromEntries(
    Object.entries(payment.payment_details ?? {}).filter(([, value]) => value != null)
  );
  return {
    amount_plus_fee: amountStr,
    amount_without_fee: amountStr,
    fee_amount: '0',
    fee_percent: 0,
    fact_fee_percent: 0,
    tolerance_percent: 0,
    ...existing,
    data: qrInvoice as unknown as Record<string, any>,
  };
}

@Injectable()
export class ExpensePaymentsListener implements OnApplicationBootstrap {
  constructor(
    @Inject(PAYMENT_PORT)
    private readonly payments: IPaymentPort,
    @Inject(EXPENSES_REQUISITE_SNAPSHOT_STORE)
    private readonly snapshots: TableStore<ExpenseRequisiteSnapshotRecord>,
    @Inject(EXPENSES_PROPOSAL_STORE)
    private readonly proposalEntities: TableStore<ExpenseProposalRecord>,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort,
    private readonly requisiteSnapshots: ExpenseRequisiteSnapshotsService
  ) {
    this.logger.setContext(ExpensePaymentsListener.name);
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.healMissingPayments();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Heal исходящих платежей по AUTHORIZED СЗ не выполнен: ${message}`);
    }
    try {
      await this.healPendingReturnPayments();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Heal QR-кодов ожидающих возвратов аванса не выполнен: ${message}`);
    }
  }

  private hasGostQrPayment(payment: InnerPayment): boolean {
    const currentData: unknown = payment.payment_details?.data;
    return (
      payment.provider === 'qrpay' &&
      typeof currentData === 'string' &&
      currentData.startsWith('ST00012|')
    );
  }

  private async healSingleReturnPayment(payment: InnerPayment): Promise<void> {
    if (payment.type !== PaymentType.EXPENSE_RETURN || !payment.id) return;
    if (this.hasGostQrPayment(payment)) return;

    const itemHash = (payment.blockchain_data as { item_hash?: string } | undefined)?.item_hash;
    const memo = itemHash ? advanceReturnMemo(itemHash) : (payment.memo ?? '');
    const qrInvoice = await this.requisiteSnapshots.buildCooperativeReturnQrString(
      payment.coopname,
      payment.quantity,
      memo
    );
    if (!qrInvoice) return;

    await this.payments.update(payment.id, {
      provider: 'qrpay',
      memo,
      payment_details: buildQrPaymentDetails(payment, qrInvoice),
    });
    this.logger.log(`Heal возврата аванса: платёж ${payment.id} обновлён на ГОСТ QR-код (${memo})`);
  }

  /**
   * Дополняет уже существующие ожидающие платежи возврата аванса (EXPENSE_RETURN,
   * созданные до внедрения ГОСТ QR-кода) назначением с номером аванса и строкой
   * ST00012 (provider = qrpay), чтобы после выкатки QR-код отображался автоматически.
   */
  private async healPendingReturnPayments(): Promise<void> {
    const pageSize = 100;
    for (let page = 1; ; page++) {
      const found = await this.payments.list(
        { status: PaymentStatus.PENDING, direction: PaymentDirection.INCOMING },
        { page, limit: pageSize, sortOrder: 'DESC' }
      );
      for (const payment of found.items) {
        await this.healSingleReturnPayment(payment);
      }
      if (page >= found.totalPages) break;
    }
  }

  /**
   * Досоздаёт платежи для уже авторизованных СЗ, если listener раньше их пропустил.
   * Идемпотентно: create пропускает позиции с существующим payment.hash = item_hash.
   */
  private async healMissingPayments(): Promise<void> {
    const rows = await this.proposalEntities.find({ status: ExpenseProposalStatus.AUTHORIZED, present: true });
    if (!rows.length) return;

    this.logger.log(`Heal платежей: проверка ${rows.length} AUTHORIZED СЗ`);
    for (const row of rows) {
      const entity = ExpenseProposalMapper.toDomain(row);
      await this.handleProposalSynced({ entity, blockNum: entity.block_num ?? 0 });
    }
  }

  @OnEvent('entitysynced::expense::proposals')
  async handleProposalSynced(payload: { entity: ExpenseProposalDomainEntity; blockNum: number }): Promise<void> {
    const { entity } = payload;

    if (entity.status !== ExpenseProposalStatus.AUTHORIZED) return;
    if (!entity.items?.length) return;

    for (const item of entity.items) {
      const itemHash = item.item_hash.toLowerCase();

      const existing = await this.payments.findByHash(itemHash);
      if (existing) continue;

      const snapshot = await this.snapshots.findOne({ coopname: entity.coopname, proposal_hash: entity.proposal_hash, item_hash: itemHash, });
      if (!snapshot) {
        // СЗ авторизована, а реквизитов нет — кассир не сможет оплатить позицию.
        this.logger.error(
          `КРИТИЧНО: СЗ ${entity.proposal_hash} авторизована, но снимок реквизитов позиции ${itemHash} не найден — платёж не создан, нужна ручная сверка`
        );
        continue;
      }

      const { amount, symbol } = QuantityUtils.parseQuantityString(item.planned_amount);
      const isOrganization = item.recipient_type === RECIPIENT_ORG;
      const now = new Date();

      const payment: InnerPaymentDraft = {
        coopname: entity.coopname,
        // Владелец платежа в реестре = тот, к кому платёж относится ЛИЧНО:
        // аванс под отчёт — пайщик-получатель (платёж виден в его личном реестре,
        // его реквизиты/сертификат). Оплата организации — это платёж самого
        // КООПЕРАТИВА (получатель-организация в реквизитах), а НЕ инициатора СЗ:
        // инициатор лишь предложил расход, деньги идут не к нему — на его столе
        // пайщика такой платёж появляться не должен. Поэтому org-платёж
        // принадлежит кооперативу (coopname): в личных реестрах пайщиков он не
        // виден (там фильтр по username), кассир видит его в общем реестре
        // платежей кооператива (без фильтра по username). На on-chain payexp это
        // не влияет — проводка берёт coopname/proposal_hash/item_hash, не username.
        username: isOrganization ? entity.coopname : item.recipient,
        quantity: amount,
        symbol,
        type: PaymentType.EXPENSE,
        direction: PaymentDirection.OUTGOING,
        // Совет уже решил — платёж сразу готов к выплате кассиром.
        status: PaymentStatus.PENDING,
        // Назначение платежа: организации — введённый при создании СЗ текст из
        // снимка; пайщику — «Аванс под отчёт №… НДС не облагается.» по хэшу
        // позиции. Пайщику текст собирается здесь, а не берётся из снимка:
        // снимки СЗ, поданных до введения номера, хранят голое «Аванс под отчёт».
        // Кассир копирует назначение as-is.
        memo: isOrganization
          ? snapshot.payment_purpose ?? EXPENSES_CHASSIS_CONFIG.advancePaymentPurpose
          : advancePaymentMemo(itemHash),
        secret: generateUniqueHash(),
        payment_method_id: snapshot.method_id ?? undefined,
        payment_details: {
          data: recipientPaymentData(snapshot, isOrganization),
          amount_plus_fee: String(amount),
          amount_without_fee: String(amount),
          fee_amount: '0',
          fee_percent: 0,
          fact_fee_percent: 0,
          tolerance_percent: 0,
        },
        // Связь с СЗ для processOutgoingPayment (payexp требует proposal_hash)
        // и для кассира (что оплачиваем).
        blockchain_data: {
          proposal_hash: entity.proposal_hash,
          item_hash: itemHash,
          description: item.description,
        },
        expired_at: undefined, // бессрочный — как прочие исходящие платежи
        created_at: now,
        updated_at: now,
        hash: itemHash,
      };

      const created = await this.payments.create(payment);
      this.logger.log(
        `СЗ ${entity.proposal_hash}: создан исходящий платёж ${created.id} по позиции ${itemHash} на ${item.planned_amount} (${payment.memo})`
      );
    }
  }
}
