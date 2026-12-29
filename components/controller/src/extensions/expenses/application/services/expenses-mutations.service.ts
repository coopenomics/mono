import { Inject, Injectable } from '@nestjs/common'

import type { InnerExpenseRequisiteItemInput } from '@coopenomics/innercoop'
import { type IGenerationOptions, Registry } from '@coopenomics/docs-templates'
import { ExpenseProposalDecisionGenerateDocumentInputDTO } from '../documents-dto/expense-proposal-decision-document.dto'
import { CreateExpenseProposalInputDTO } from '../dto/create-expense-proposal.input'
import type { ExpenseItemInputDTO } from '../dto/expense-item.input'
import { PayExpenseItemInputDTO } from '../dto/pay-expense-item.input'
import { ReportExpenseItemInputDTO } from '../dto/report-expense-item.input'
import { ExpenseReportOutcome, ExpenseReportResultDTO } from '../dto/report-expense-item.output'
import { ReturnExpenseItemInputDTO } from '../dto/return-expense-item.input'
import { OverspendExpenseItemInputDTO } from '../dto/overspend-expense-item.input'
import { SubmitExpenseReportInputDTO } from '../dto/submit-expense-report.input'
import {
  EXPENSES_BLOCKCHAIN_PORT,
  ExpensesBlockchainPort,
} from '../../domain/interfaces/expenses-blockchain.port'
import {
  EXPENSE_PROPOSAL_REPOSITORY,
  ExpenseProposalRepository,
} from '../../domain/repositories/expense-proposal.repository'
import type { IExpenseItemBlockchainData } from '../../domain/interfaces/expense-proposal-blockchain.interface'
import { ExpenseMechanics } from '../../domain/enums/expense-mechanics.enum'
import { ExpenseRecipientType } from '../../domain/enums/expense-recipient-type.enum'
import { ExpenseCounterpartiesService } from './expense-counterparties.service'
import { ExpenseReportState } from '../../domain/enums/expense-report-state.enum'
import {
  EXPENSES_CHASSIS_CONFIG,
  advanceOverspendMemo,
  advanceReturnMemo,
} from '../../domain/expenses-chassis.config'
import { ExpenseRequisiteSnapshotsService } from './expense-requisite-snapshots.service'
import type { InnerGeneratedDocument } from '@coopenomics/innercoop';
import { QuantityUtils, generateHashFromString, generateUniqueHash, ExpenseProposalStatementGenerateDocumentInputDTO, DomainError, SignedDigitalDocumentInputDTO } from '@coopenomics/extension-kit';
import { PAYMENT_PORT, type IPaymentPort, type InnerPaymentDraft, PaymentStatus, PaymentType, PaymentDirection,
  type InnerTransactResult,
  DOCUMENT_PORT,
  type IDocumentPort,
} from '@coopenomics/innercoop';

/** Зеркало ExpenseDomain::Mechanics::ADVANCE контракта expense. */
const MECHANICS_ADVANCE = 0

/**
 * Строки СЗ адресуются по item_hash: повтор хэша внутри записки сделал бы
 * выбор строки неоднозначным. Контракт expense проверяет то же самое, здесь —
 * чтобы отказ пришёл до цепи и снимков реквизитов.
 */
function assertUniqueItemHashes(items: CreateExpenseProposalInputDTO['items']): void {
  const seen = new Set<string>()
  for (const item of items) {
    const hash = item.item_hash.trim().toLowerCase()
    if (seen.has(hash))
      throw DomainError.badRequest('EXPENSES_DUPLICATE_ITEM_HASH')
    seen.add(hash)
  }
}

/**
 * Callback финализации задают только контракты-инициаторы (branch, capital,
 * edubridge) своим inline-вызовом expense::createexp: привязать его через
 * общую мутацию к записи без состояния инициатора нельзя.
 */
function assertNoClientCallback(callback: CreateExpenseProposalInputDTO['callback']): void {
  if (callback && ((callback.contract ?? '') !== '' || (callback.action ?? '') !== '' || (callback.data ?? '') !== ''))
    throw DomainError.badRequest('EXPENSES_CALLBACK_FORBIDDEN')
}

/**
 * Write-сервис расходов.
 *
 * Подписывает ключом кооператива (`active`), `account = expense`. Для пайщик-actions
 * (`reportexp` / `returnexp`) — тот же канон, что в capital (`createCommit` пайщика
 * сервисно подписан кооперативом). Авторизация / отклонение СЗ идут через решение
 * совета (callbacks authexp/declexp от контракта soviet) — здесь их нет.
 */
@Injectable()
export class ExpensesMutationsService {
  constructor(
    @Inject(EXPENSES_BLOCKCHAIN_PORT)
    private readonly chain: ExpensesBlockchainPort,
    @Inject(DOCUMENT_PORT) private readonly generator: IDocumentPort,
    private readonly requisiteSnapshots: ExpenseRequisiteSnapshotsService,
    @Inject(EXPENSE_PROPOSAL_REPOSITORY)
    private readonly proposals: ExpenseProposalRepository,
    @Inject(PAYMENT_PORT)
    private readonly payments: IPaymentPort,
    private readonly counterparties: ExpenseCounterpartiesService
  ) {}

  async generateExpenseProposalStatementDocument(
    data: ExpenseProposalStatementGenerateDocumentInputDTO,
    options: IGenerationOptions
  ): Promise<InnerGeneratedDocument> {
    const registry_id = Registry.ExpenseProposalStatement.registry_id

    // Фонд списания — параметр шасси, фронт его не передаёт
    const proposal = { ...data.proposal, fund_name: EXPENSES_CHASSIS_CONFIG.fundNameDative }

    // Приватная часть позиций — имя/реквизиты/назначение платежа. Полные реквизиты
    // получателей подставляет сервер по payment_method_id (фронт знает только
    // сокращённое представление). Эти данные НЕ публикуются в блокчейн: они
    // сохраняются off-chain в doc_data фабрики, а в meta документа едет только
    // doc_data_hash. Корреляция с публичной позицией — по number.
    const privateItems = await Promise.all(
      data.items.map(async (item) => {
        let requisites = item.requisites
        let recipientName = item.recipient_name
        let paymentPurpose = item.payment_purpose
        if (item.payment_method_id) {
          const owner = item.recipient_username || data.username
          requisites = await this.requisiteSnapshots.formatForOwner(owner, item.payment_method_id)
        }
        // Организация из реестра контрагентов: наименование и реквизиты — из
        // карточки, назначение по умолчанию — тоже из неё (задача 99D-35).
        if (item.recipient_type === ExpenseRecipientType.ORG && item.counterparty_id) {
          const { record, requisitesText } = await this.counterparties.forPayment(data.coopname, item.counterparty_id)
          recipientName = record.name
          requisites = requisitesText
          paymentPurpose = paymentPurpose || record.payment_purpose || undefined
        }
        return {
          number: item.number,
          recipient_name: recipientName,
          requisites,
          // Пайщику назначение платежа не вводится — всегда «Аванс под отчёт»
          payment_purpose:
            item.recipient_type === ExpenseRecipientType.ORG
              ? paymentPurpose
              : EXPENSES_CHASSIS_CONFIG.advancePaymentPurpose,
        }
      })
    )

    const privatePayload: Registry.ExpenseProposalStatement.PrivateData = { items: privateItems }
    const { hash: doc_data_hash } = await this.generator.saveData(
      privatePayload as unknown as Record<string, unknown>,
      registry_id
    )

    // Публичные позиции — без реквизитов/имени/назначения (только структура и суммы).
    const items: Registry.ExpenseProposalStatement.IExpenseItem[] = data.items.map((item) => ({
      number: item.number,
      description: item.description,
      amount: item.amount,
      recipient_type: item.recipient_type,
      mechanics: item.mechanics,
    }))

    const action = {
      ...data,
      registry_id,
      proposal,
      items,
      doc_data_hash,
    } as unknown as Registry.ExpenseProposalStatement.Action

    return this.generator.generate({ data: action, options: options || {} })
  }

  async generateExpenseProposalDecisionDocument(
    data: ExpenseProposalDecisionGenerateDocumentInputDTO,
    options: IGenerationOptions
  ): Promise<InnerGeneratedDocument> {
    data.registry_id = Registry.ExpenseProposalDecision.registry_id
    return this.generator.generate({ data: data as unknown as Registry.ExpenseProposalDecision.Action, options: options || {} })
  }

  async createExpenseProposal(input: CreateExpenseProposalInputDTO): Promise<InnerTransactResult> {
    assertUniqueItemHashes(input.items)
    assertNoClientCallback(input.callback)

    // Валидация реквизитов ДО блокчейна, снимок — ПОСЛЕ (канон gateway
    // prepareWithdraw → persistWithdraw). Реквизиты в чейн не пишутся.
    const requisiteItems = toRequisiteItems(input.proposal_hash, input.items)
    await this.requisiteSnapshots.validate(input.coopname, requisiteItems)

    const items = input.items.map((it) => ({
      item_hash: it.item_hash,
      mechanics: it.mechanics === ExpenseMechanics.DIRECT ? 1 : 0,
      recipient_type:
        it.recipient_type === ExpenseRecipientType.SELF
          ? 0
          : it.recipient_type === ExpenseRecipientType.MEMBER
            ? 1
            : 2,
      recipient: it.recipient,
      description: it.description,
      planned_amount: it.planned_amount,
      actual_amount: it.planned_amount,
      status: 0,
    }))

    // Вход приходит простым объектом (ValidationPipe без transform), поэтому
    // методов DTO у него нет: до 25.09.2026 здесь падало «toDocument is not a
    // function», и служебную записку через API подать было нельзя вовсе.
    const statement = new SignedDigitalDocumentInputDTO(input.statement).toDocument()

    const result = await this.chain.createExp({
      coopname: input.coopname,
      username: input.username,
      proposal_hash: input.proposal_hash,
      source_wallet: input.source_wallet,
      items,
      callback: {
        contract: input.callback?.contract ?? '',
        action: input.callback?.action ?? '',
        data: input.callback?.data ?? '',
      },
      statement: {
        version: statement.version,
        hash: statement.hash,
        doc_hash: statement.doc_hash,
        meta_hash: statement.meta_hash,
        meta: statement.meta,
        signatures: statement.signatures,
      } as any,
    })

    await this.requisiteSnapshots.snapshot(input.coopname, requisiteItems)

    return result
  }

  async payExpenseItem(input: PayExpenseItemInputDTO): Promise<InnerTransactResult> {
    return this.chain.payExp({
      coopname: input.coopname,
      proposal_hash: input.proposal_hash,
      item_hash: input.item_hash,
      actual_amount: input.actual_amount,
    })
  }

  /**
   * Отчёт пайщика по строке-авансу. Если факт совпал с выданным авансом (или не
   * указан) — закрываем позицию on-chain (`reportexp`). Если факт расходится —
   * заводим платёжку расчёта разницы (возврат/доплата) и откладываем `reportexp`
   * до её подтверждения кассиром (контракт принимает returnexp/overspendexp
   * только пока позиция в статусе PAID, поэтому расчёт обязан пройти ДО закрытия).
   */
  async reportExpenseItem(input: ReportExpenseItemInputDTO): Promise<ExpenseReportResultDTO> {
    // Защита от повторного отчёта. Позиция on-chain остаётся PAID до подтверждения
    // расчётной платёжки кассой (reportexp отложен), поэтому без этого guard'а
    // пайщик/кассир могли отчитываться многократно на разные суммы, плодя дубль-
    // платёжки расчёта (идемпотентность createSettlementPayment — лишь по виду
    // возврат/доплата, не по факту «отчёт уже подан»). Источник истины —
    // report_state в зеркале платежа выдачи аванса.
    const reportState = await this.getAdvanceReportState(input.item_hash)
    if (reportState === ExpenseReportState.CLOSED) {
      throw DomainError.badRequest('EXPENSES_REPORT_ALREADY_SUBMITTED')
    }
    if (
      reportState === ExpenseReportState.SETTLEMENT_PENDING &&
      (await this.hasOpenSettlementPayment(input.coopname, input.item_hash))
    ) {
      throw DomainError.badRequest('EXPENSES_REPORT_ALREADY_SUBMITTED')
    }

    if (!input.actual_amount) {
      return this.closeAdvanceReport(input)
    }

    const { proposal, item } = await this.loadAdvanceItemForReport(input)

    // База расчёта — фактически ВЫДАННЫЙ аванс (item.actual_amount после payexp),
    // а не план: устойчиво к частичной выдаче аванса кассиром.
    const advance = parseAssetToMinor(item.actual_amount)
    const factual = parseAssetToMinor(input.actual_amount)
    if (advance.symbol !== factual.symbol) {
      throw DomainError.badRequest('EXPENSES_SYMBOL_MISMATCH')
    }

    const deltaMinor = factual.minor - advance.minor
    if (deltaMinor === 0) {
      return this.closeAdvanceReport(input)
    }

    const isUnderspend = deltaMinor < 0
    if (!isUnderspend) {
      await this.assertExpenseOverspendAllowed(
        input.coopname,
        proposal,
        input.item_hash,
        deltaMinor,
        advance.symbol,
        advance.precision
      )
    }
    const diffAmount = Math.abs(deltaMinor) / 10 ** advance.precision
    const diffAsset = QuantityUtils.formatQuantityForBlockchain(diffAmount, advance.symbol)
    const paymentHash = await this.createSettlementPayment(
      input.coopname,
      input.proposal_hash,
      item,
      isUnderspend,
      diffAmount,
      advance.symbol
    )

    // Отчёт подан, но позиция закроется (reportexp) только после подтверждения
    // платёжки расчёта кассой — фиксируем промежуточное состояние для реестра.
    // reported_amount храним рядом, чтобы реестр показывал заявленный факт
    // (а не выданный аванс) и не предлагал отчитаться повторно.
    await this.markAdvanceReportState(input.item_hash, ExpenseReportState.SETTLEMENT_PENDING, {
      reported_amount: input.actual_amount,
    })

    return {
      outcome: isUnderspend ? ExpenseReportOutcome.RETURN_PENDING : ExpenseReportOutcome.OVERSPEND_PENDING,
      settlement_amount: diffAsset,
      settlement_payment_hash: paymentHash,
    }
  }

  private async closeAdvanceReport(input: ReportExpenseItemInputDTO): Promise<ExpenseReportResultDTO> {
    const transaction = await this.chain.reportExp({
      coopname: input.coopname,
      proposal_hash: input.proposal_hash,
      item_hash: input.item_hash,
    })
    await this.markAdvanceReportState(input.item_hash, ExpenseReportState.CLOSED)
    return { outcome: ExpenseReportOutcome.CLOSED, transaction: transaction as any }
  }

  private async loadAdvanceItemForReport(input: ReportExpenseItemInputDTO) {
    const proposal = await this.proposals.findByProposalHash(input.proposal_hash)
    const item = proposal?.items?.find(
      (i) => i.item_hash?.toLowerCase() === input.item_hash.toLowerCase()
    )
    if (!proposal || !item) {
      throw DomainError.notFound('EXPENSES_ITEM_NOT_FOUND')
    }
    if (item.mechanics !== MECHANICS_ADVANCE) {
      throw DomainError.badRequest('EXPENSES_REPORT_ONLY_FOR_ADVANCE')
    }
    return { proposal, item }
  }

  /**
   * Единый потолок перерасхода (C28-120): итоговая фактическая сумма по расходу
   * не может превышать двукратный изначально заявленный план (2 × total_planned).
   * Зеркало проверки в `expense::overspendexp`: проверяем правило до создания
   * платёжки расчёта, учитывая уже заведённые ожидающие доплаты по другим
   * строкам той же служебной записки.
   */
  private async assertExpenseOverspendAllowed(
    coopname: string,
    proposal: {
      total_planned?: string | null
      total_actual?: string | null
      items?: readonly IExpenseItemBlockchainData[] | null
    },
    currentItemHash: string,
    deltaMinor: number,
    symbol: string,
    precision: number
  ): Promise<void> {
    if (!proposal.total_planned || !proposal.total_actual) {
      throw DomainError.badRequest('EXPENSES_OVERSPEND_LIMIT_EXCEEDED')
    }
    const planned = parseAssetToMinor(proposal.total_planned)
    const totalActual = parseAssetToMinor(proposal.total_actual)
    if (planned.symbol !== symbol || totalActual.symbol !== symbol) {
      throw DomainError.badRequest('EXPENSES_SYMBOL_MISMATCH')
    }

    const unpaidPlannedMinor = (proposal.items ?? [])
      .filter((i) => i.status === 0 && i.planned_amount)
      .reduce((acc, i) => {
        const p = parseAssetToMinor(i.planned_amount)
        if (p.symbol !== symbol) {
          throw DomainError.badRequest('EXPENSES_SYMBOL_MISMATCH')
        }
        return acc + p.minor
      }, 0)

    const pendingMinor = await this.sumPendingOverspendsMinor(
      coopname,
      proposal.items ?? [],
      currentItemHash,
      precision
    )
    if (totalActual.minor + unpaidPlannedMinor + pendingMinor + deltaMinor > planned.minor * 2) {
      throw DomainError.badRequest('EXPENSES_OVERSPEND_LIMIT_EXCEEDED')
    }
  }

  private async sumPendingOverspendsMinor(
    coopname: string,
    items: readonly IExpenseItemBlockchainData[],
    currentItemHash: string,
    precision: number
  ): Promise<number> {
    const current = currentItemHash.toLowerCase()
    const scale = 10 ** precision
    let total = 0
    for (const other of items) {
      if (!other.item_hash || other.item_hash.toLowerCase() === current) continue
      const hash = this.settlementPaymentHash(coopname, other.item_hash, false)
      const payment = await this.payments.findByHash(hash)
      if (payment && isOpenSettlementStatus(payment.status)) {
        total += Math.round(Number(payment.quantity ?? 0) * scale)
      }
    }
    return total
  }

  private async hasOpenSettlementPayment(coopname: string, itemHash: string): Promise<boolean> {
    for (const isUnderspend of [true, false]) {
      const payment = await this.payments.findByHash(this.settlementPaymentHash(coopname, itemHash, isUnderspend))
      if (!payment) continue
      if (payment.status === undefined || isOpenSettlementStatus(payment.status)) {
        return true
      }
    }
    return false
  }

  private settlementPaymentHash(coopname: string, itemHash: string, isUnderspend: boolean): string {
    const kind = isUnderspend ? 'return' : 'overspend'
    return generateHashFromString(`expense-settlement:${coopname}:${itemHash.toLowerCase()}:${kind}`)
  }

  /**
   * Зеркалит состояние отчёта в платёж выдачи аванса (hash платежа = item_hash) —
   * реестр платежей показывает «Требуется отчёт / подан / принят» рядом со
   * статусом платежа, не дёргая цепь. Статус платежа при этом не трогаем.
   */
  private async markAdvanceReportState(
    itemHash: string,
    state: ExpenseReportState,
    extra?: Record<string, unknown>
  ): Promise<void> {
    const payment = await this.payments.findByHash(itemHash.toLowerCase())
    if (!payment?.id) return
    await this.payments.update(payment.id, {
      blockchain_data: { ...(payment.blockchain_data ?? {}), report_state: state, ...(extra ?? {}) },
    })
  }

  /**
   * Текущее состояние отчёта по строке-авансу — из зеркала в платеже выдачи
   * (`blockchain_data.report_state`). AWAITING по умолчанию: отчёт ещё не подан.
   * Нужен guard'у reportExpenseItem против повторной подачи.
   */
  private async getAdvanceReportState(itemHash: string): Promise<ExpenseReportState> {
    const payment = await this.payments.findByHash(itemHash.toLowerCase())
    const state = (payment?.blockchain_data as { report_state?: ExpenseReportState } | undefined)?.report_state
    return state ?? ExpenseReportState.AWAITING
  }

  /**
   * Подбирает провайдера и payload реквизитов для расчётного платежа:
   * при недорасходе собирает ГОСТ QR-код (`ST00012|...`, provider = qrpay)
   * либо откатывается к сырым реквизитам кооператива; при перерасходе берёт
   * снимок реквизитов позиции СЗ.
   */
  private async resolveSettlementPayload(
    coopname: string,
    proposalHash: string,
    itemHash: string,
    isUnderspend: boolean,
    amount: number,
    memo: string
  ): Promise<{ provider?: string; data: Record<string, any> }> {
    if (isUnderspend) {
      const qrInvoice = await this.requisiteSnapshots.buildCooperativeReturnQrString(coopname, amount, memo)
      if (qrInvoice) {
        return { provider: 'qrpay', data: qrInvoice as unknown as Record<string, any> }
      }
      const coopRequisite = await this.requisiteSnapshots.getCooperativeRequisiteData(coopname)
      return { data: coopRequisite?.data ?? { requisites: coopRequisite?.requisites ?? '' } }
    }
    const itemRequisite = await this.requisiteSnapshots.getItemRequisiteData(coopname, proposalHash, itemHash)
    return { data: itemRequisite?.data ?? { requisites: itemRequisite?.requisites ?? '' } }
  }

  /**
   * Заводит manual-confirm платёжку расчёта разницы в общем реестре платежей
   * (как платёж выдачи аванса) — кассир подтверждает по факту движения денег, и
   * gateway проводит on-chain returnexp/overspendexp + reportexp. Идемпотентно по
   * детерминированному хэшу: повторный отчёт по той же позиции платёжку не плодит.
   */
  private async createSettlementPayment(
    coopname: string,
    proposalHash: string,
    item: IExpenseItemBlockchainData,
    isUnderspend: boolean,
    amount: number,
    symbol: string
  ): Promise<string> {
    const itemHash = item.item_hash.toLowerCase()
    const hash = this.settlementPaymentHash(coopname, itemHash, isUnderspend)

    const existing = await this.payments.findByHash(hash)
    if (existing && !isTerminalUnpaidSettlementStatus(existing.status)) {
      return existing.hash
    }

    const memo = isUnderspend ? advanceReturnMemo(itemHash) : advanceOverspendMemo(itemHash)
    const { provider, data } = await this.resolveSettlementPayload(
      coopname,
      proposalHash,
      itemHash,
      isUnderspend,
      amount,
      memo
    )

    const now = new Date()
    const paymentDetails = buildSettlementPaymentDetails(data, amount)

    if (existing?.id) {
      await this.payments.update(existing.id, {
        status: PaymentStatus.PENDING,
        quantity: amount,
        symbol,
        provider,
        memo,
        message: '',
        payment_details: paymentDetails,
        updated_at: now,
      })
      return existing.hash
    }

    const created = await this.payments.create(
      buildSettlementPaymentDraft({
        coopname,
        proposalHash,
        item,
        isUnderspend,
        amount,
        symbol,
        provider,
        memo,
        paymentDetails,
        hash,
        now,
      })
    )
    return created.hash
  }

  async returnExpenseItem(input: ReturnExpenseItemInputDTO): Promise<InnerTransactResult> {
    return this.chain.returnExp({
      coopname: input.coopname,
      proposal_hash: input.proposal_hash,
      item_hash: input.item_hash,
      return_amount: input.return_amount,
    })
  }

  async overspendExpenseItem(input: OverspendExpenseItemInputDTO): Promise<InnerTransactResult> {
    return this.chain.overspendExp({
      coopname: input.coopname,
      proposal_hash: input.proposal_hash,
      item_hash: input.item_hash,
      overspend_amount: input.overspend_amount,
    })
  }

  async submitExpenseReport(input: SubmitExpenseReportInputDTO): Promise<InnerTransactResult> {
    return this.chain.closeExp({
      coopname: input.coopname,
      proposal_hash: input.proposal_hash,
    })
  }
}

const OPEN_SETTLEMENT_STATUSES = new Set<PaymentStatus>([
  PaymentStatus.PENDING,
  PaymentStatus.PROCESSING,
  PaymentStatus.PAID,
])

const TERMINAL_UNPAID_SETTLEMENT_STATUSES = new Set<PaymentStatus>([
  PaymentStatus.FAILED,
  PaymentStatus.CANCELLED,
  PaymentStatus.EXPIRED,
])

function isOpenSettlementStatus(status: PaymentStatus | undefined): boolean {
  return status !== undefined && OPEN_SETTLEMENT_STATUSES.has(status)
}

function isTerminalUnpaidSettlementStatus(status: PaymentStatus | undefined): boolean {
  return status !== undefined && TERMINAL_UNPAID_SETTLEMENT_STATUSES.has(status)
}

function buildSettlementPaymentDetails(data: Record<string, any>, amount: number) {
  const amountStr = amount.toFixed(2)
  return {
    data,
    amount_plus_fee: amountStr,
    amount_without_fee: amountStr,
    fee_amount: '0',
    fee_percent: 0,
    fact_fee_percent: 0,
    tolerance_percent: 0,
  }
}

function buildSettlementPaymentDraft(params: {
  coopname: string
  proposalHash: string
  item: IExpenseItemBlockchainData
  isUnderspend: boolean
  amount: number
  symbol: string
  provider?: string
  memo: string
  paymentDetails: ReturnType<typeof buildSettlementPaymentDetails>
  hash: string
  now: Date
}): InnerPaymentDraft {
  const itemHash = params.item.item_hash.toLowerCase()
  return {
    coopname: params.coopname,
    username: params.item.recipient,
    quantity: params.amount,
    symbol: params.symbol,
    type: params.isUnderspend ? PaymentType.EXPENSE_RETURN : PaymentType.EXPENSE_OVERSPEND,
    direction: params.isUnderspend ? PaymentDirection.INCOMING : PaymentDirection.OUTGOING,
    status: PaymentStatus.PENDING,
    provider: params.provider,
    memo: params.memo,
    secret: generateUniqueHash(),
    payment_method_id: undefined,
    payment_details: params.paymentDetails,
    blockchain_data: {
      proposal_hash: params.proposalHash.toLowerCase(),
      item_hash: itemHash,
      description: params.item.description,
    },
    expired_at: undefined,
    created_at: params.now,
    updated_at: params.now,
    hash: params.hash,
  }
}

/**
 * Парсит asset-строку ("800.0000 RUB") в целые минорные единицы по precision
 * символа — сравнение/вычитание сумм без ошибок плавающей точки.
 */
function parseAssetToMinor(asset: string): { minor: number; symbol: string; precision: number } {
  const { amount, symbol } = QuantityUtils.parseQuantityString(asset)
  const precision = QuantityUtils.getPrecisionForSymbol(symbol)
  return { minor: Math.round(amount * 10 ** precision), symbol, precision }
}

function toRequisiteItems(proposalHash: string, items: ExpenseItemInputDTO[]): InnerExpenseRequisiteItemInput[] {
  return items.map((it) => ({
    proposalHash,
    itemHash: it.item_hash,
    recipient: it.recipient,
    isOrganization: it.recipient_type === ExpenseRecipientType.ORG,
    mechanics: it.mechanics === ExpenseMechanics.DIRECT ? 'DIRECT' : 'ADVANCE',
    paymentMethodId: it.payment_method_id,
    counterpartyId: it.counterparty_id,
    requisites: it.requisites,
    paymentPurpose: it.payment_purpose,
    recipientName: it.recipient_name,
  }))
}
