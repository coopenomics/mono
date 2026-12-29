import { ExpensesMutationsService } from './expenses-mutations.service'
import type { ExpensesBlockchainPort } from '../../domain/interfaces/expenses-blockchain.port'
import type { ExpenseProposalRepository } from '../../domain/repositories/expense-proposal.repository'
import type { PayExpenseItemInputDTO } from '../dto/pay-expense-item.input'
import type { ReportExpenseItemInputDTO } from '../dto/report-expense-item.input'
import { ExpenseReportOutcome } from '../dto/report-expense-item.output'
import type { ReturnExpenseItemInputDTO } from '../dto/return-expense-item.input'
import type { OverspendExpenseItemInputDTO } from '../dto/overspend-expense-item.input'
import type { SubmitExpenseReportInputDTO } from '../dto/submit-expense-report.input'
import type { CreateExpenseProposalInputDTO } from '../dto/create-expense-proposal.input'
import { ExpenseMechanics } from '../../domain/enums/expense-mechanics.enum'
import { ExpenseRecipientType } from '../../domain/enums/expense-recipient-type.enum'
import { ExpenseReportState } from '../../domain/enums/expense-report-state.enum'
import type { IPaymentPort } from '@coopenomics/innercoop';
import {
  PaymentStatus,
  PaymentType,
  PaymentDirection,
  type IDocumentPort,
} from '@coopenomics/innercoop';
import { platformSettings } from '@coopenomics/extension-kit';
import { Registry } from '@coopenomics/docs-templates';

// Символ/precision берём из конфига ноды — тесты расчёта разницы не зависят от
// того, какой именно root_govern_symbol сконфигурирован в окружении CI.
const SYM = platformSettings().blockchain.rootGovernSymbol
const PREC = platformSettings().blockchain.rootGovernPrecision
const asset = (n: number) => `${n.toFixed(PREC)} ${SYM}`

/**
 * Контракт-тест: backend-mutations пробрасывают payload в `ExpensesBlockchainPort`
 * с корректным action-mapping. createExpenseProposal раскладывает подписанный
 * document2 через `.toDocument()` и снимает реквизиты получателей-пайщиков.
 * authexp/declexp — callbacks решения совета, у backend'а их нет.
 */
describe('ExpensesMutationsService', () => {
  let service: ExpensesMutationsService
  let chain: jest.Mocked<ExpensesBlockchainPort>
  let generator: jest.Mocked<Pick<IDocumentPort, 'generate' | 'saveData'>>
  let requisiteSnapshots: {
    validate: jest.Mock
    snapshot: jest.Mock
    formatForOwner: jest.Mock
    getItemRequisiteData: jest.Mock
    getCooperativeRequisiteData: jest.Mock
    buildCooperativeReturnQrString: jest.Mock
  }
  let proposals: { findByProposalHash: jest.Mock }
  let payments: { findByHash: jest.Mock; create: jest.Mock; update: jest.Mock }
  let counterparties: { forPayment: jest.Mock }

  const fakeResult = { response: { transaction_id: 'tx_abc' } } as never

  beforeEach(() => {
    chain = {
      createExp: jest.fn().mockResolvedValue(fakeResult),
      payExp: jest.fn().mockResolvedValue(fakeResult),
      reportExp: jest.fn().mockResolvedValue(fakeResult),
      returnExp: jest.fn().mockResolvedValue(fakeResult),
      overspendExp: jest.fn().mockResolvedValue(fakeResult),
      closeExp: jest.fn().mockResolvedValue(fakeResult),
    } as unknown as jest.Mocked<ExpensesBlockchainPort>
    generator = {
      generate: jest.fn().mockResolvedValue({} as never),
      // Приватная часть сметы сохраняется отдельно от документа: сервис берёт
      // из ответа только хэш и кладёт его в документ.
      saveData: jest.fn().mockResolvedValue({ hash: 'test-doc-data-hash' } as never),
    }
    requisiteSnapshots = {
      validate: jest.fn().mockResolvedValue(undefined),
      snapshot: jest.fn().mockResolvedValue(undefined),
      formatForOwner: jest.fn().mockResolvedValue('Банковский перевод: счёт 40817810000000000000, Банк ВТБ (ПАО)'),
      getItemRequisiteData: jest.fn().mockResolvedValue({ data: { bank_name: 'ВТБ' }, requisites: 'счёт пайщика' }),
      getCooperativeRequisiteData: jest.fn().mockResolvedValue({ data: { bank_name: 'Банк кооператива' }, requisites: 'счёт кооператива' }),
      buildCooperativeReturnQrString: jest.fn().mockImplementation((_coop: string, amount: number, memo: string) =>
        Promise.resolve(`ST00012|Name=ПК ВОСХОД|PersonalAcc=40702810900000000001|BankName=Банк кооператива|BIC=044525225|CorrespAcc=30101810400000000225|Sum=${Math.round(amount * 100)}|Purpose=${memo}|PayeeINN=7700000000|KPP=770001001`)
      ),
    }
    proposals = { findByProposalHash: jest.fn().mockResolvedValue(null) }
    counterparties = {
      forPayment: jest.fn().mockResolvedValue({
        record: { id: 7, name: 'ООО «Энергосбыт»', kind: 'LEGAL', payment_purpose: 'Оплата электроэнергии', requisites: {} },
        requisitesText: 'ИНН 7707083893, КПП 773601001\nРасчётный счёт 40702810938000000001, Банк ПАО Сбербанк, БИК 044525225',
      }),
    }
    payments = {
      findByHash: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((p) => Promise.resolve({ ...p, id: 'pay-1' })),
      update: jest.fn().mockResolvedValue(undefined),
    }
    service = new ExpensesMutationsService(
      chain,
      generator as unknown as IDocumentPort,
      requisiteSnapshots as never,
      proposals as unknown as ExpenseProposalRepository,
      payments as unknown as IPaymentPort,
      counterparties as never
    )
  })

  // СЗ-зеркало с одной строкой-авансом на пайщика, выданный аванс = 1000.
  const mockProposalWithAdvance = (advance = 1000) =>
    proposals.findByProposalHash.mockResolvedValue({
      proposal_hash: '0xabc',
      total_planned: asset(advance),
      total_actual: asset(advance),
      items: [
        {
          // Зеркало хранит mechanics/recipient_type числами (ExpenseDomain enum):
          // ADVANCE=0, MEMBER=1. PAID=1.
          item_hash: '0xdef',
          mechanics: 0,
          recipient_type: 1,
          recipient: 'petrov',
          description: 'Закупка кормов',
          planned_amount: asset(advance),
          actual_amount: asset(advance),
          status: 1,
        },
      ],
    } as never)

  const makeSignedDoc = (overrides: Partial<{ hash: string; doc_hash: string; meta_hash: string }> = {}) => ({
    version: '1',
    hash: overrides.hash ?? '0xhash',
    doc_hash: overrides.doc_hash ?? '0xdoc',
    meta_hash: overrides.meta_hash ?? '0xmeta',
    meta: { title: 'Заявление', registry_id: Registry.ExpenseProposalStatement.registry_id },
    signatures: [
      {
        id: 0,
        signed_hash: '0xsignedhash',
        signer: 'ivanov',
        public_key: 'EOS6...',
        signature: 'SIG_K1_...',
        signed_at: '2026-06-02T10:00:00',
        meta: '',
      },
    ],
    // Метода toDocument у входа нет: GraphQL отдаёт простой объект
    // (ValidationPipe без transform). Прежняя подделка с toDocument прятала
    // ошибку, из-за которой записку нельзя было подать (до 25.09.2026).
  })

  it('createExpenseProposal → chain.createExp с раскладкой items + document2', async () => {
    const input: CreateExpenseProposalInputDTO = {
      coopname: 'voskhod',
      username: 'ivanov',
      proposal_hash: '0xabc',
      source_wallet: 'w.cap.blago',
      items: [
        {
          item_hash: '0xitem1',
          mechanics: ExpenseMechanics.ADVANCE,
          recipient_type: ExpenseRecipientType.MEMBER,
          recipient: 'petrov',
          description: 'Закупка кормов',
          planned_amount: '5000.0000 RUB',
          payment_method_id: 'pm-1',
        },
      ],
      statement: makeSignedDoc() as any,
    } as CreateExpenseProposalInputDTO

    await service.createExpenseProposal(input)

    expect(chain.createExp).toHaveBeenCalledTimes(1)
    const call = chain.createExp.mock.calls[0][0]
    expect(call.coopname).toBe('voskhod')
    expect(call.username).toBe('ivanov')
    expect(call.proposal_hash).toBe('0xabc')
    expect(call.source_wallet).toBe('w.cap.blago')
    expect(call.items).toHaveLength(1)
    expect(call.items[0].item_hash).toBe('0xitem1')
    expect(call.items[0].mechanics).toBe(0)
    expect(call.items[0].recipient_type).toBe(1)
    expect(call.callback).toEqual({ contract: '', action: '', data: '' })
    expect(call.statement.doc_hash).toBe('0xdoc')
    // В цепь мета уходит строкой (document2).
    expect(JSON.parse(call.statement.meta)).toEqual({ title: 'Заявление', registry_id: 2010 })

    // Реквизиты: валидация до блокчейна, снимок — после.
    expect(requisiteSnapshots.validate).toHaveBeenCalledTimes(1)
    expect(requisiteSnapshots.snapshot).toHaveBeenCalledTimes(1)
    const snapItems = requisiteSnapshots.snapshot.mock.calls[0][1]
    expect(snapItems[0]).toMatchObject({
      proposalHash: '0xabc',
      itemHash: '0xitem1',
      recipient: 'petrov',
      isOrganization: false,
      paymentMethodId: 'pm-1',
    })
  })

  it('createExpenseProposal: ошибка валидации реквизитов не доходит до блокчейна', async () => {
    requisiteSnapshots.validate.mockRejectedValue(new Error('Не указаны реквизиты получателя'))
    const input: CreateExpenseProposalInputDTO = {
      coopname: 'voskhod',
      username: 'ivanov',
      proposal_hash: '0xabc',
      source_wallet: 'w.cap.blago',
      items: [
        {
          item_hash: '0xitem1',
          mechanics: ExpenseMechanics.ADVANCE,
          recipient_type: ExpenseRecipientType.SELF,
          recipient: 'ivanov',
          description: 'Канцелярия',
          planned_amount: '1000.0000 RUB',
        },
      ],
      statement: makeSignedDoc() as any,
    } as CreateExpenseProposalInputDTO

    await expect(service.createExpenseProposal(input)).rejects.toThrow('Не указаны реквизиты')
    expect(chain.createExp).not.toHaveBeenCalled()
  })

  it('createExpenseProposal: повтор item_hash в строках отклоняется до цепи и снимков реквизитов', async () => {
    const input: CreateExpenseProposalInputDTO = {
      coopname: 'voskhod',
      username: 'ivanov',
      proposal_hash: '0xabc',
      source_wallet: 'w.sov.budget',
      items: [
        {
          item_hash: '0xITEM1',
          mechanics: ExpenseMechanics.ADVANCE,
          recipient_type: ExpenseRecipientType.SELF,
          recipient: 'ivanov',
          description: 'Канцелярия',
          planned_amount: '1000.0000 RUB',
        },
        {
          item_hash: '0xitem1',
          mechanics: ExpenseMechanics.ADVANCE,
          recipient_type: ExpenseRecipientType.SELF,
          recipient: 'ivanov',
          description: 'Канцелярия повторно',
          planned_amount: '1000.0000 RUB',
        },
      ],
      statement: makeSignedDoc() as any,
    } as CreateExpenseProposalInputDTO

    await expect(service.createExpenseProposal(input)).rejects.toMatchObject({ code: 'EXPENSES_DUPLICATE_ITEM_HASH' })
    expect(requisiteSnapshots.validate).not.toHaveBeenCalled()
    expect(requisiteSnapshots.snapshot).not.toHaveBeenCalled()
    expect(chain.createExp).not.toHaveBeenCalled()
  })

  it('createExpenseProposal: callback через общую мутацию запрещён — его задают контракты-инициаторы', async () => {
    const input: CreateExpenseProposalInputDTO = {
      coopname: 'voskhod',
      username: 'ivanov',
      proposal_hash: '0xabc',
      source_wallet: 'w.brn.expns',
      items: [
        {
          item_hash: '0xitem1',
          mechanics: ExpenseMechanics.ADVANCE,
          recipient_type: ExpenseRecipientType.SELF,
          recipient: 'ivanov',
          description: 'Канцелярия',
          planned_amount: '1000.0000 RUB',
        },
      ],
      callback: { contract: 'branch', action: 'onexpdone', data: '' },
      statement: makeSignedDoc() as any,
    } as CreateExpenseProposalInputDTO

    await expect(service.createExpenseProposal(input)).rejects.toMatchObject({ code: 'EXPENSES_CALLBACK_FORBIDDEN' })
    expect(requisiteSnapshots.validate).not.toHaveBeenCalled()
    expect(chain.createExp).not.toHaveBeenCalled()
  })

  it('payExpenseItem → chain.payExp({coopname, proposal_hash, item_hash, actual_amount})', async () => {
    const input = {
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      actual_amount: '100.0000 RUB',
    } as PayExpenseItemInputDTO

    await service.payExpenseItem(input)

    expect(chain.payExp).toHaveBeenCalledWith({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      actual_amount: '100.0000 RUB',
    })
  })

  it('reportExpenseItem → chain.reportExp({coopname, proposal_hash, item_hash})', async () => {
    const input = {
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
    } as ReportExpenseItemInputDTO

    const result = await service.reportExpenseItem(input)

    expect(chain.reportExp).toHaveBeenCalledWith({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
    })
    expect(result.outcome).toBe(ExpenseReportOutcome.CLOSED)
    expect(payments.create).not.toHaveBeenCalled()
  })

  it('reportExpenseItem: факт == аванс → CLOSED, платёжка расчёта не заводится', async () => {
    mockProposalWithAdvance(1000)
    // Платёж выдачи аванса (hash = item_hash) — для зеркалирования report_state.
    payments.findByHash.mockResolvedValue({ id: 'adv-1', hash: '0xdef', blockchain_data: { proposal_hash: '0xabc' } })
    const result = await service.reportExpenseItem({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      actual_amount: asset(1000),
    } as ReportExpenseItemInputDTO)

    expect(result.outcome).toBe(ExpenseReportOutcome.CLOSED)
    expect(chain.reportExp).toHaveBeenCalledTimes(1)
    expect(payments.create).not.toHaveBeenCalled()
    // Отчёт принят → зеркалим CLOSED в платёж аванса.
    expect(payments.update).toHaveBeenCalledWith('adv-1', {
      blockchain_data: { proposal_hash: '0xabc', report_state: ExpenseReportState.CLOSED },
    })
  })

  it('reportExpenseItem: недорасход → входящая платёжка EXPENSE_RETURN на разницу, reportexp отложен', async () => {
    mockProposalWithAdvance(1000)
    // Платёжка расчёта (хэш settlement) ещё не заведена → null (чтобы create сработал);
    // платёж выдачи аванса (item_hash '0xdef') существует → для зеркалирования report_state.
    payments.findByHash.mockImplementation((h: string) =>
      Promise.resolve(h === '0xdef' ? { id: 'adv-1', hash: '0xdef', blockchain_data: {} } : null),
    )
    const result = await service.reportExpenseItem({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      actual_amount: asset(800),
    } as ReportExpenseItemInputDTO)

    expect(result.outcome).toBe(ExpenseReportOutcome.RETURN_PENDING)
    expect(result.settlement_amount).toBe(asset(200))
    expect(chain.reportExp).not.toHaveBeenCalled()
    expect(payments.create).toHaveBeenCalledTimes(1)
    // Отчёт подан, ждём расчёт → зеркалим SETTLEMENT_PENDING + заявленный факт
    // (reported_amount) в платёж аванса; факт нужен реестру вместо выданного аванса.
    expect(payments.update).toHaveBeenCalledWith('adv-1', {
      blockchain_data: {
        report_state: ExpenseReportState.SETTLEMENT_PENDING,
        reported_amount: asset(800),
      },
    })
    const payment = payments.create.mock.calls[0][0]
    expect(payment.type).toBe(PaymentType.EXPENSE_RETURN)
    expect(payment.direction).toBe(PaymentDirection.INCOMING)
    expect(payment.username).toBe('petrov')
    expect(payment.quantity).toBe(200)
    expect(payment.blockchain_data).toMatchObject({ proposal_hash: '0xabc', item_hash: '0xdef' })
    // Недорасход: назначение привязано к номеру аванса, а в payment_details.data
    // кладётся ГОСТ QR-строка (provider=qrpay) для сканирования банковским приложением.
    expect(payment.memo).toContain('№0xdef')
    expect(payment.memo).not.toContain('ё')
    expect(payment.provider).toBe('qrpay')
    expect(requisiteSnapshots.buildCooperativeReturnQrString).toHaveBeenCalledWith('voskhod', 200, payment.memo)
    expect(payment.payment_details?.data).toContain('ST00012|')
    expect(payment.payment_details?.data).toContain(`Sum=20000|Purpose=${payment.memo}`)
  })

  it('reportExpenseItem: недорасход без банковского счёта кооператива → fallback на реквизиты кооператива', async () => {
    mockProposalWithAdvance(1000)
    requisiteSnapshots.buildCooperativeReturnQrString.mockResolvedValueOnce(null)
    payments.findByHash.mockImplementation((h: string) =>
      Promise.resolve(h === '0xdef' ? { id: 'adv-1', hash: '0xdef', blockchain_data: {} } : null),
    )

    await service.reportExpenseItem({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      actual_amount: asset(800),
    } as ReportExpenseItemInputDTO)

    const payment = payments.create.mock.calls[0][0]
    expect(payment.provider).toBeUndefined()
    expect(requisiteSnapshots.getCooperativeRequisiteData).toHaveBeenCalledWith('voskhod')
    expect(payment.payment_details?.data).toMatchObject({ bank_name: 'Банк кооператива' })
  })

  it('reportExpenseItem: перерасход → исходящая платёжка EXPENSE_OVERSPEND на разницу, reportexp отложен', async () => {
    mockProposalWithAdvance(1000)
    const result = await service.reportExpenseItem({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      actual_amount: asset(1200),
    } as ReportExpenseItemInputDTO)

    expect(result.outcome).toBe(ExpenseReportOutcome.OVERSPEND_PENDING)
    expect(result.settlement_amount).toBe(asset(200))
    expect(chain.reportExp).not.toHaveBeenCalled()
    expect(payments.create).toHaveBeenCalledTimes(1)
    const payment = payments.create.mock.calls[0][0]
    expect(payment.type).toBe(PaymentType.EXPENSE_OVERSPEND)
    expect(payment.direction).toBe(PaymentDirection.OUTGOING)
    expect(payment.quantity).toBe(200)
    // Перерасход: реквизиты для выплаты — снимок реквизитов пайщика по позиции.
    expect(requisiteSnapshots.getItemRequisiteData).toHaveBeenCalledWith('voskhod', '0xabc', '0xdef')
    expect(payment.payment_details?.data).toMatchObject({ bank_name: 'ВТБ' })
  })

  it('reportExpenseItem: перерасход по расходу участка (w.mkt.ipool) в пределах 2× плана допускается', async () => {
    proposals.findByProposalHash.mockResolvedValue({
      proposal_hash: '0xabc',
      source_wallet: 'w.mkt.ipool',
      total_planned: asset(10000),
      total_actual: asset(10000),
      callback: { contract: 'branch', action: 'onexpdone', data: '' },
      items: [
        {
          item_hash: '0xdef',
          mechanics: 0,
          recipient_type: 0,
          recipient: 'ant',
          description: 'Аренда помещения',
          planned_amount: asset(10000),
          actual_amount: asset(10000),
          status: 1,
        },
      ],
    })
    const result = await service.reportExpenseItem({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      actual_amount: asset(20000),
    } as ReportExpenseItemInputDTO)

    expect(result.outcome).toBe(ExpenseReportOutcome.OVERSPEND_PENDING)
    expect(result.settlement_amount).toBe(asset(10000))
    expect(payments.create).toHaveBeenCalledTimes(1)
  })

  it('reportExpenseItem: перерасход сверх 2× плана по расходу участка (w.mkt.ipool) запрещён до создания платёжки', async () => {
    proposals.findByProposalHash.mockResolvedValue({
      proposal_hash: '0xabc',
      source_wallet: 'w.mkt.ipool',
      total_planned: asset(10000),
      total_actual: asset(10000),
      callback: { contract: 'branch', action: 'onexpdone', data: '' },
      items: [
        {
          item_hash: '0xdef',
          mechanics: 0,
          recipient_type: 0,
          recipient: 'ant',
          description: 'Аренда помещения',
          planned_amount: asset(10000),
          actual_amount: asset(10000),
          status: 1,
        },
      ],
    })
    await expect(
      service.reportExpenseItem({
        coopname: 'voskhod',
        proposal_hash: '0xabc',
        item_hash: '0xdef',
        actual_amount: asset(20001),
      } as ReportExpenseItemInputDTO),
    ).rejects.toMatchObject({ code: 'EXPENSES_OVERSPEND_LIMIT_EXCEEDED' })
    expect(payments.create).not.toHaveBeenCalled()
  })

  it('reportExpenseItem: перерасход сверх 2× плана по программному расходу Благороста (w.cap.pgexp) запрещён до создания платёжки', async () => {
    proposals.findByProposalHash.mockResolvedValue({
      proposal_hash: '0xabc',
      source_wallet: 'w.cap.pgexp',
      total_planned: asset(1000),
      total_actual: asset(1000),
      callback: { contract: 'capital', action: 'onpgexpdone', data: '' },
      items: [
        {
          item_hash: '0xdef',
          mechanics: 0,
          recipient_type: 0,
          recipient: 'ant',
          description: 'Хозрасходы программы',
          planned_amount: asset(1000),
          actual_amount: asset(1000),
          status: 1,
        },
      ],
    })
    await expect(
      service.reportExpenseItem({
        coopname: 'voskhod',
        proposal_hash: '0xabc',
        item_hash: '0xdef',
        actual_amount: asset(2001),
      } as ReportExpenseItemInputDTO),
    ).rejects.toMatchObject({ code: 'EXPENSES_OVERSPEND_LIMIT_EXCEEDED' })
    expect(payments.create).not.toHaveBeenCalled()
  })

  it('reportExpenseItem: вторая одновременная доплата по другому авансу того же СЗ учитывает уже ожидающую платёжку в потолке 2×', async () => {
    proposals.findByProposalHash.mockResolvedValue({
      proposal_hash: '0xabc',
      source_wallet: 'w.mkt.ipool',
      total_planned: asset(10000),
      total_actual: asset(10000),
      callback: { contract: 'branch', action: 'onexpdone', data: '' },
      items: [
        {
          item_hash: '0xitem1',
          mechanics: 0,
          recipient_type: 0,
          recipient: 'ant',
          description: 'Позиция 1',
          planned_amount: asset(5000),
          actual_amount: asset(5000),
          status: 1,
        },
        {
          item_hash: '0xitem2',
          mechanics: 0,
          recipient_type: 0,
          recipient: 'bob',
          description: 'Позиция 2',
          planned_amount: asset(5000),
          actual_amount: asset(5000),
          status: 1,
        },
      ],
    })
    // По первой позиции уже заведена ожидающая платёжка доплаты на 8000 RUB:
    // потолок 2× = 20000, свободный остаток доплаты = 20000 - 10000 - 8000 = 2000 RUB,
    // поэтому доплата 2500 (actual 7500) по второй позиции запрещена.
    payments.findByHash.mockImplementation(async (hash: string) =>
      hash === '0xitem2' ? null : { hash, status: PaymentStatus.PENDING, quantity: 8000 },
    )
    await expect(
      service.reportExpenseItem({
        coopname: 'voskhod',
        proposal_hash: '0xabc',
        item_hash: '0xitem2',
        actual_amount: asset(7500),
      } as ReportExpenseItemInputDTO),
    ).rejects.toMatchObject({ code: 'EXPENSES_OVERSPEND_LIMIT_EXCEEDED' })
    expect(payments.create).not.toHaveBeenCalled()
  })

  it('reportExpenseItem: потолок 2× учитывает неоплаченные позиции (APPROVED) той же служебной записки', async () => {
    proposals.findByProposalHash.mockResolvedValue({
      proposal_hash: '0xabc',
      source_wallet: 'w.brn.expns',
      total_planned: asset(2000),
      total_actual: asset(1000),
      callback: { contract: 'branch', action: 'onexpdone', data: '' },
      items: [
        {
          item_hash: '0xitem1',
          mechanics: 0,
          recipient_type: 0,
          recipient: 'ant',
          description: 'Оплаченный аванс',
          planned_amount: asset(1000),
          actual_amount: asset(1000),
          status: 1,
        },
        {
          item_hash: '0xitem2',
          mechanics: 1,
          recipient_type: 2,
          recipient: '',
          description: 'Ещё не оплаченная прямая позиция',
          planned_amount: asset(1000),
          actual_amount: asset(0),
          status: 0,
        },
      ],
    })
    // Потолок 2× = 4000, уже оплачено 1000 + зарезервировано под неоплаченную позицию 1000 = 2000.
    // Доплата 2500 (actual 3500) дала бы итог 4500 после оплаты второй позиции → отказ.
    await expect(
      service.reportExpenseItem({
        coopname: 'voskhod',
        proposal_hash: '0xabc',
        item_hash: '0xitem1',
        actual_amount: asset(3500),
      } as ReportExpenseItemInputDTO),
    ).rejects.toMatchObject({ code: 'EXPENSES_OVERSPEND_LIMIT_EXCEEDED' })
    expect(payments.create).not.toHaveBeenCalled()
  })

  it('reportExpenseItem: повторный отчёт после FAILED/CANCELLED расчётного платежа оживляет платёжку в PENDING без тупика', async () => {
    mockProposalWithAdvance(1000)
    // Аванс остался с report_state = SETTLEMENT_PENDING, а платёжка доплаты перешла в FAILED
    // (например, при первой попытке было недостаточно средств в инвест-пуле или на участке).
    payments.findByHash.mockImplementation(async (hash: string) => {
      if (hash === '0xdef') {
        return {
          id: 'adv-1',
          hash: '0xdef',
          blockchain_data: { proposal_hash: '0xabc', report_state: ExpenseReportState.SETTLEMENT_PENDING },
        }
      }
      return { id: 'ovr-1', hash, status: PaymentStatus.FAILED, quantity: 500 }
    })

    const result = await service.reportExpenseItem({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      actual_amount: asset(1300),
    } as ReportExpenseItemInputDTO)

    expect(result.outcome).toBe(ExpenseReportOutcome.OVERSPEND_PENDING)
    expect(result.settlement_amount).toBe(asset(300))
    expect(payments.create).not.toHaveBeenCalled()
    expect(payments.update).toHaveBeenCalledWith(
      'ovr-1',
      expect.objectContaining({
        status: PaymentStatus.PENDING,
        quantity: 300,
        message: '',
      }),
    )
  })

  it('reportExpenseItem: повторный отчёт по той же позиции платёжку не дублирует (идемпотентность)', async () => {
    mockProposalWithAdvance(1000)
    payments.findByHash.mockResolvedValue({ hash: 'existing-hash' })
    const result = await service.reportExpenseItem({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      actual_amount: asset(800),
    } as ReportExpenseItemInputDTO)

    expect(result.outcome).toBe(ExpenseReportOutcome.RETURN_PENDING)
    expect(result.settlement_payment_hash).toBe('existing-hash')
    expect(payments.create).not.toHaveBeenCalled()
  })

  it('reportExpenseItem: повторный отчёт после поданного (SETTLEMENT_PENDING) запрещён', async () => {
    mockProposalWithAdvance(1000)
    // Платёж аванса уже несёт report_state SETTLEMENT_PENDING — отчёт подан ранее,
    // позиция on-chain ещё PAID (расчёт не подтверждён). Повторный отчёт обязан
    // отбиться на бэке, иначе плодятся дубль-платёжки расчёта.
    payments.findByHash.mockResolvedValue({
      id: 'adv-1',
      hash: '0xdef',
      blockchain_data: { proposal_hash: '0xabc', report_state: ExpenseReportState.SETTLEMENT_PENDING },
    })
    await expect(
      service.reportExpenseItem({
        coopname: 'voskhod',
        proposal_hash: '0xabc',
        item_hash: '0xdef',
        actual_amount: asset(800),
      } as ReportExpenseItemInputDTO),
    ).rejects.toThrow('Отчёт по этой позиции уже подан')
    expect(payments.create).not.toHaveBeenCalled()
  })

  it('returnExpenseItem → chain.returnExp({coopname, proposal_hash, item_hash, return_amount})', async () => {
    const input = {
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      return_amount: '50.0000 RUB',
    } as ReturnExpenseItemInputDTO

    await service.returnExpenseItem(input)

    expect(chain.returnExp).toHaveBeenCalledWith({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      return_amount: '50.0000 RUB',
    })
  })

  it('overspendExpenseItem → chain.overspendExp({coopname, proposal_hash, item_hash, overspend_amount})', async () => {
    const input = {
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      overspend_amount: '200.0000 RUB',
    } as OverspendExpenseItemInputDTO

    await service.overspendExpenseItem(input)

    expect(chain.overspendExp).toHaveBeenCalledWith({
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      item_hash: '0xdef',
      overspend_amount: '200.0000 RUB',
    })
  })

  it('submitExpenseReport → chain.closeExp({coopname, proposal_hash})', async () => {
    const input = {
      coopname: 'voskhod',
      proposal_hash: '0xabc',
      total_actual_amount: '1500.0000 RUB',
      comment: 'пиар-кампания апрель',
    } as SubmitExpenseReportInputDTO

    await service.submitExpenseReport(input)

    expect(chain.closeExp).toHaveBeenCalledWith({ coopname: 'voskhod', proposal_hash: '0xabc' })
  })

  // 99D-35: организация из реестра контрагентов — наименование и реквизиты в
  // документе записки берутся из карточки, назначение по умолчанию — тоже.
  describe('документ записки с контрагентом', () => {
    const generateInput = (item: Record<string, unknown>) =>
      ({
        coopname: 'voskhod',
        username: 'chair',
        proposal_hash: 'a'.repeat(64),
        proposal: { description: 'Электроэнергия', total_amount: '1000.0000 RUB', items_count: 1, source_wallet: 'w.brn.expns', deadline: '11.12.2026' },
        items: [{ number: '1', description: 'Электроэнергия', amount: '1000.0000 RUB', recipient_type: 'ORG', mechanics: 'DIRECT', ...item }],
      }) as any

    it('наименование и реквизиты — из карточки контрагента, назначение по умолчанию — из неё же', async () => {
      await service.generateExpenseProposalStatementDocument(generateInput({ counterparty_id: 7, recipient_name: 'подмена', requisites: 'подмена' }), {} as any)
      expect(counterparties.forPayment).toHaveBeenCalledWith('voskhod', 7)
      const saved = (generator.saveData.mock.calls[0][0] as any).items[0]
      expect(saved).toMatchObject({ recipient_name: 'ООО «Энергосбыт»', payment_purpose: 'Оплата электроэнергии' })
      expect(saved.requisites).toContain('ИНН 7707083893')
    })

    it('назначение из записки важнее назначения по умолчанию', async () => {
      await service.generateExpenseProposalStatementDocument(generateInput({ counterparty_id: 7, payment_purpose: 'Счёт № 5' }), {} as any)
      expect((generator.saveData.mock.calls[0][0] as any).items[0].payment_purpose).toBe('Счёт № 5')
    })

    it('без контрагента организация идёт в документ по тексту формы', async () => {
      await service.generateExpenseProposalStatementDocument(
        generateInput({ recipient_name: 'ООО «Хостинг»', requisites: 'ИНН 9719026854', payment_purpose: 'Оплата хостинга' }),
        {} as any
      )
      expect(counterparties.forPayment).not.toHaveBeenCalled()
      expect((generator.saveData.mock.calls[0][0] as any).items[0]).toMatchObject({ recipient_name: 'ООО «Хостинг»', requisites: 'ИНН 9719026854' })
    })
  })
})
