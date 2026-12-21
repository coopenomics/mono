import { TableStore } from '@coopenomics/extension-kit';
import { EXPENSES_REQUISITE_SNAPSHOT_STORE } from '../../infrastructure/database/expenses-stores';
import { Inject, Injectable, Logger } from '@nestjs/common'
import type { InnerExpenseRequisiteItemInput } from '@coopenomics/innercoop'
import { advancePaymentMemo } from '../../domain/expenses-chassis.config'
import { ExpenseRequisiteSnapshotRecord } from '../../infrastructure/entities/expense-requisite-snapshot.record'
import { formatPaymentMethodRequisites } from '../../domain/utils/format-requisites.util'
import {
  PAYMENT_METHOD_PORT,
  type IPaymentMethodPort,
  ORGANIZATION_PORT,
  type IOrganizationPort,
  type InnerBankTransferData,
} from '@coopenomics/innercoop';
import { DomainError, bankSafeText } from '@coopenomics/extension-kit';
import { ExpenseCounterpartiesService } from './expense-counterparties.service';

/**
 * Получатель в снимке. У организации аккаунта нет (recipient пуст) — её
 * называет введённое при подаче название; без него реестр и кассир видят
 * прочерк. Старый клиент названия не шлёт — тогда получатель прежний.
 */
function snapshotRecipient(it: InnerExpenseRequisiteItemInput): string {
  if (!it.isOrganization) return it.recipient
  return it.recipientName?.trim() || it.recipient
}

/**
 * Снимки реквизитов получателей по строкам СЗ. Канон gateway prepareWithdraw →
 * persistWithdraw: `validate` зовётся ДО on-chain заявки (метод существует),
 * `snapshot` — ПОСЛЕ (данные метода копируются на момент создания СЗ).
 * Реквизиты в чейн не пишутся — только в БД шасси и в документ 2010.
 */
@Injectable()
export class ExpenseRequisiteSnapshotsService {
  private readonly logger = new Logger(ExpenseRequisiteSnapshotsService.name)

  constructor(
    @Inject(PAYMENT_METHOD_PORT)
    private readonly paymentMethods: IPaymentMethodPort,
    @Inject(EXPENSES_REQUISITE_SNAPSHOT_STORE)
    private readonly repository: TableStore<ExpenseRequisiteSnapshotRecord>,
    private readonly counterparties: ExpenseCounterpartiesService,
    @Inject(ORGANIZATION_PORT)
    private readonly organizations: IOrganizationPort
  ) {}

  async validate(coopname: string, items: InnerExpenseRequisiteItemInput[]): Promise<void> {
    await this.resolve(coopname, items)
  }

  async snapshot(coopname: string, items: InnerExpenseRequisiteItemInput[]): Promise<void> {
    const snapshots = await this.resolve(coopname, items)
    if (snapshots.length === 0) return
    try {
      await this.repository.saveMany(snapshots)
    } catch (error: any) {
      // On-chain заявка уже создана — без снимка бухгалтер не получит реквизиты
      // для оплаты. Требуется ручная сверка.
      this.logger.error(
        `КРИТИЧНО: СЗ ${items[0]?.proposalHash} создана on-chain, но снимок реквизитов не сохранён: ${error.message}`,
        error
      )
      throw error
    }
  }

  /** Снимки реквизитов всех строк СЗ — для сверки советом на странице расхода. */
  async listByProposal(coopname: string, proposalHash: string): Promise<ExpenseRequisiteSnapshotRecord[]> {
    return this.repository.find({ coopname, proposal_hash: proposalHash.toLowerCase() }, { order: { id: 'ASC' } })
  }

  /** Полные реквизиты платёжного метода пайщика строкой — для документов. */
  async formatForOwner(username: string, methodId: string): Promise<string> {
    const method = await this.paymentMethods.get({ username, method_id: methodId })
    return formatPaymentMethodRequisites(method)
  }

  /**
   * Снимок реквизитов пайщика по позиции СЗ — куда кассир платит при доплате
   * перерасхода (тот же платёжный метод, что и при выдаче аванса).
   */
  async getItemRequisiteData(
    coopname: string,
    proposalHash: string,
    itemHash: string
  ): Promise<{ data: Record<string, unknown> | null; requisites: string } | null> {
    const snapshot = await this.repository.findOne({ coopname, proposal_hash: proposalHash.toLowerCase(), item_hash: itemHash.toLowerCase() })
    if (!snapshot) return null
    return { data: snapshot.data ?? null, requisites: snapshot.requisites ?? '' }
  }

  /**
   * Банковские реквизиты самого кооператива — куда пайщик возвращает
   * неиспользованный аванс (недорасход). Берём дефолтный (или первый) платёжный
   * метод аккаунта кооператива.
   */
  async getCooperativeRequisiteData(
    coopname: string
  ): Promise<{ data: Record<string, unknown> | null; requisites: string } | null> {
    const list = await this.paymentMethods.list(coopname, { page: 1, limit: 50, sortOrder: 'ASC' })
    const methods = list.items ?? []
    const method = methods.find((m) => m.is_default) ?? methods[0]
    if (!method) return null
    return {
      data: method.data as unknown as Record<string, unknown>,
      requisites: formatPaymentMethodRequisites(method),
    }
  }

  /**
   * Возвращает банковские реквизиты расчётного счёта кооператива (предпочитая
   * основной метод `bank_transfer`) либо `null`, если обязательные поля не заданы.
   */
  private async pickCooperativeBankAccount(coopname: string): Promise<InnerBankTransferData | null> {
    const list = await this.paymentMethods.list(coopname, { page: 1, limit: 50, sortOrder: 'ASC' })
    const bankMethods = (list.items ?? []).filter((m) => m.method_type === 'bank_transfer')
    const method = bankMethods.find((m) => m.is_default) ?? bankMethods[0]
    if (!method) return null

    const bank = method.data as unknown as Partial<InnerBankTransferData> | undefined
    const hasRequired = Boolean(bank?.account_number && bank?.bank_name && bank?.details?.bik && bank?.details?.corr)
    return hasRequired ? (bank as InnerBankTransferData) : null
  }

  /**
   * ГОСТ-строка QR-кода (`ST00012|...`) для возврата пайщиком неиспользованного
   * аванса на расчётный счёт кооператива — в том же формате, что у провайдера
   * `qrpay`, чтобы банковское приложение сразу заполнило реквизиты и назначение.
   * Возвращает `null`, если у кооператива не задан банковский счёт или ИНН.
   */
  async buildCooperativeReturnQrString(
    coopname: string,
    amount: number,
    memo: string
  ): Promise<string | null> {
    const bank = await this.pickCooperativeBankAccount(coopname)
    if (!bank) return null

    const cooperative = await this.organizations.findByUsername(coopname)
    if (!cooperative?.full_name || !cooperative.details?.inn) return null

    const sumMinor = Math.round(Number(amount) * 100)
    const kpp = cooperative.details.kpp ?? ''

    return bankSafeText(
      `ST00012|Name=${cooperative.full_name}|PersonalAcc=${bank.account_number}|BankName=${bank.bank_name}|BIC=${bank.details.bik}|CorrespAcc=${bank.details.corr}|Sum=${sumMinor}|Purpose=${memo}|PayeeINN=${cooperative.details.inn}|KPP=${kpp}`
    )
  }

  /**
   * Организация из реестра контрагентов (задача 99D-35): наименование и
   * реквизиты для кассира — из карточки контрагента, а не из текста формы.
   * Текст реквизитов в подписанной записке обязан совпасть с карточкой: если
   * контрагента поправили между составлением и подачей, записку составляют
   * заново — иначе совет утвердил бы одни реквизиты, а кассир заплатил бы по
   * другим.
   */
  private async fromCounterparty(
    coopname: string,
    it: InnerExpenseRequisiteItemInput,
    snapshot: ExpenseRequisiteSnapshotRecord
  ): Promise<void> {
    const { record, requisitesText } = await this.counterparties.forPayment(coopname, it.counterpartyId as number)
    if (it.requisites?.trim() && it.requisites.trim() !== requisitesText) {
      throw DomainError.badRequest('EXPENSES_COUNTERPARTY_CHANGED')
    }
    snapshot.recipient = record.name
    snapshot.method_id = String(record.id)
    snapshot.method_type = 'counterparty'
    snapshot.data = { counterparty_id: record.id, kind: record.kind, name: record.name, requisites: record.requisites }
    snapshot.requisites = requisitesText
    snapshot.payment_purpose = bankSafeText(it.paymentPurpose || record.payment_purpose || undefined) ?? null
  }

  private async resolve(
    coopname: string,
    items: InnerExpenseRequisiteItemInput[]
  ): Promise<ExpenseRequisiteSnapshotRecord[]> {
    return Promise.all(
      items.map(async (it) => {
        // Инвариант шасси: пайщику — только аванс под отчёт (средства на личные
        // реквизиты, расходом станут после отчёта чеком); организации — только
        // прямая оплата по выставленным реквизитам.
        if (it.isOrganization && it.mechanics !== 'DIRECT') {
          throw DomainError.badRequest('EXPENSES_ORG_ONLY_DIRECT')
        }
        if (!it.isOrganization && it.mechanics !== 'ADVANCE') {
          throw DomainError.badRequest('EXPENSES_MEMBER_ONLY_ADVANCE', { recipient: it.recipient })
        }

        const snapshot = this.repository.create({
          coopname,
          proposal_hash: it.proposalHash.toLowerCase(),
          item_hash: it.itemHash.toLowerCase(),
          recipient: snapshotRecipient(it),
          method_id: null,
          method_type: null,
          data: null,
          requisites: it.requisites ?? '',
          // Назначение платежа организации кассир копирует в банк — без «ё».
          payment_purpose: bankSafeText(it.paymentPurpose) ?? null,
        })

        if (it.isOrganization) {
          if (it.counterpartyId) await this.fromCounterparty(coopname, it, snapshot)
          return snapshot
        }

        // Пайщику назначение платежа фиксированное — кассир в платёжке всегда
        // указывает «Аванс под отчёт №… НДС не облагается.» (суть расхода — в
        // описании позиции); то же назначение показывают детали служебной записки
        snapshot.payment_purpose = advancePaymentMemo(snapshot.item_hash)

        if (!it.paymentMethodId) {
          throw DomainError.badRequest('EXPENSES_RECIPIENT_REQUISITES_MISSING', { recipient: it.recipient })
        }

        const method = await this.paymentMethods.get({
          username: it.recipient,
          method_id: it.paymentMethodId,
        })

        snapshot.method_id = method.method_id
        snapshot.method_type = method.method_type
        snapshot.data = method.data as unknown as Record<string, unknown>
        snapshot.requisites = formatPaymentMethodRequisites(method)
        return snapshot
      })
    )
  }
}
