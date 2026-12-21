/**
 * Взнос и смена статуса платежа — отказы со своей причиной.
 *
 * До 25.09.2026 взнос на 0 и −100 RUB принимался (в реестре кассира
 * появлялся платёж на отрицательную сумму), а любой сбой смены статуса —
 * в том числе попытка отменить уже проведённый платёж — выдавался за
 * «платёж не найден». Нашёл внешний слой.
 */
import { GatewayInteractor } from '~/application/gateway/interactors/gateway.interactor';
import { PaymentStatusEnum } from '~/domain/gateway/enums/payment-status.enum';
import { PaymentDirectionEnum, PaymentTypeEnum } from '~/domain/gateway/enums/payment-type.enum';

function makeInteractor(payment: any = null, gatewayBlockchainPortOverrides: Record<string, any> = {}) {
  const gatewayBlockchainPort = {
    completeOutcome: jest.fn(async () => ({})),
    declineOutcome: jest.fn(async () => ({})),
    completeIncome: jest.fn(async () => ({})),
    ...gatewayBlockchainPortOverrides,
  } as any;
  const paymentRepository = {
    expireOutdatedPayments: jest.fn(async () => undefined),
    findActivePendingPayment: jest.fn(async () => null),
    findById: jest.fn(async () => payment),
    setPaymentStatus: jest.fn(async (_id: string, status: PaymentStatusEnum) =>
      payment ? { ...payment, status } : null
    ),
    update: jest.fn(async (_id: string, patch: any) => (payment ? { ...payment, ...patch } : null)),
  } as any;
  const stub = {} as any;
  const interactor = new GatewayInteractor(
    gatewayBlockchainPort,
    paymentRepository,
    stub,
    stub,
    stub,
    stub,
    stub,
    stub,
    stub
  );
  return { interactor, paymentRepository, gatewayBlockchainPort };
}

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e: any) {
    return e.code ?? null;
  }
}

describe('взнос — только положительная сумма', () => {
  it.each([0, -100, Number.NaN])('сумма %p — отказ до создания платежа', async (quantity) => {
    const { interactor, paymentRepository } = makeInteractor();
    const code = await codeOf(interactor.createDeposit({ username: 'ivanov', quantity, symbol: 'RUB' } as any));
    expect(code).toBe('GATEWAY_DEPOSIT_AMOUNT_NOT_POSITIVE');
    expect(paymentRepository.findActivePendingPayment).not.toHaveBeenCalled();
  });
});

describe('смена статуса — настоящая причина отказа', () => {
  it('проведённый платёж не отменяется, и ответ говорит именно это', async () => {
    const { interactor, paymentRepository } = makeInteractor({ id: 'p1', status: PaymentStatusEnum.COMPLETED });
    const code = await codeOf(interactor.setPaymentStatus({ id: 'p1', status: PaymentStatusEnum.CANCELLED } as any));
    expect(code).toBe('GATEWAY_PAYMENT_STATUS_CHANGE_FORBIDDEN');
    expect(paymentRepository.setPaymentStatus).not.toHaveBeenCalled();
  });

  // Платёж «ожидает решения совета» (заведён до заявок на выплату) кассир не
  // трогает: дальше его переводит только решение совета (решение владельца 04.11.2026).
  it('платёж «ожидает решения совета» кассир не переводит — отказ до решения совета', async () => {
    const { interactor, paymentRepository } = makeInteractor({ id: 'p2', status: PaymentStatusEnum.AWAITING_AUTHORIZATION });
    const code = await codeOf(interactor.setPaymentStatus({ id: 'p2', status: PaymentStatusEnum.COMPLETED } as any));
    expect(code).toBe('GATEWAY_PAYMENT_STATUS_CHANGE_FORBIDDEN');
    expect(paymentRepository.setPaymentStatus).not.toHaveBeenCalled();
  });

  it('системную выплату «ожидает решения совета» платежом не завести — только заявкой', async () => {
    const { interactor } = makeInteractor(null);
    const code = await codeOf(
      interactor.createSystemOutgoingPayment({ payment_hash: 'h', status: PaymentStatusEnum.AWAITING_AUTHORIZATION } as any)
    );
    expect(code).toBe('GATEWAY_PAYOUT_BEFORE_COUNCIL_FORBIDDEN');
  });

  it('несуществующий платёж — «не найден»', async () => {
    const { interactor } = makeInteractor(null);
    const code = await codeOf(interactor.setPaymentStatus({ id: 'nope', status: PaymentStatusEnum.PAID } as any));
    expect(code).toBe('GATEWAY_PAYMENT_NOT_FOUND');
  });
});

describe('отклонение исходящего платежа кассиром — вызов gateway::outdecline в цепи (99D-44)', () => {
  const baseOutgoing = {
    id: 'out-1',
    coopname: 'voskhod',
    username: 'supplier1',
    quantity: 1000,
    symbol: 'RUB',
    type: PaymentTypeEnum.PAYMENT,
    direction: PaymentDirectionEnum.OUTGOING,
    status: PaymentStatusEnum.PENDING,
    hash: 'abc123',
    created_at: new Date(),
    updated_at: new Date(),
  };

  it('отклонение выплаты поставщику (PAYMENT) вызывает declineOutcome в цепи ДО смены статуса в БД', async () => {
    const order: string[] = [];
    const { interactor, paymentRepository, gatewayBlockchainPort } = makeInteractor(baseOutgoing, {
      declineOutcome: jest.fn(async () => {
        order.push('chain:declineOutcome');
        return {};
      }),
    });
    paymentRepository.setPaymentStatus.mockImplementation(async (_id: string, status: PaymentStatusEnum) => {
      order.push('db:setPaymentStatus');
      return { ...baseOutgoing, status };
    });

    const res = await interactor.setPaymentStatus({
      id: 'out-1',
      status: PaymentStatusEnum.CANCELLED,
      message: 'Неверные реквизиты',
    });

    expect(gatewayBlockchainPort.declineOutcome).toHaveBeenCalledWith({
      coopname: 'voskhod',
      outcome_hash: 'abc123',
      reason: 'Неверные реквизиты',
    });
    expect(order).toEqual(['chain:declineOutcome', 'db:setPaymentStatus']);
    expect(res.status).toBe(PaymentStatusEnum.CANCELLED);
  });

  it('отказ цепи при declineOutcome не переводит платёж в CANCELLED в БД', async () => {
    const { interactor, paymentRepository } = makeInteractor(
      { ...baseOutgoing, type: PaymentTypeEnum.AID },
      {
        declineOutcome: jest.fn(async () => {
          throw new Error('assertion failure with message: BRANCH_AID_DECLINE_FORBIDDEN: отказ невозможен');
        }),
      }
    );

    await expect(
      interactor.setPaymentStatus({
        id: 'out-1',
        status: PaymentStatusEnum.CANCELLED,
        message: 'попытка отмены',
      })
    ).rejects.toThrow('BRANCH_AID_DECLINE_FORBIDDEN');
    expect(paymentRepository.setPaymentStatus).not.toHaveBeenCalled();
  });

  it('если объект в gateway::outcomes уже стёрт (GATEWAY_OUTCOME_NOT_FOUND) — статус в БД переводится в CANCELLED', async () => {
    const { interactor, paymentRepository } = makeInteractor(baseOutgoing, {
      declineOutcome: jest.fn(async () => {
        throw new Error('assertion failure with message: GATEWAY_OUTCOME_NOT_FOUND: Объект возврата не существует');
      }),
    });

    const res = await interactor.setPaymentStatus({
      id: 'out-1',
      status: PaymentStatusEnum.CANCELLED,
      message: 'Неверные реквизиты',
    });

    expect(paymentRepository.setPaymentStatus).toHaveBeenCalledWith('out-1', PaymentStatusEnum.CANCELLED);
    expect(res.status).toBe(PaymentStatusEnum.CANCELLED);
  });

  it.each([PaymentTypeEnum.EXPENSE, PaymentTypeEnum.EXPENSE_OVERSPEND])(
    'исходящий платёж расхода (%s) не обращается к gateway::outcomes',
    async (type) => {
      const { interactor, paymentRepository, gatewayBlockchainPort } = makeInteractor({ ...baseOutgoing, type });

      await interactor.setPaymentStatus({
        id: 'out-1',
        status: PaymentStatusEnum.CANCELLED,
      });

      expect(gatewayBlockchainPort.declineOutcome).not.toHaveBeenCalled();
      expect(paymentRepository.setPaymentStatus).toHaveBeenCalledWith('out-1', PaymentStatusEnum.CANCELLED);
    }
  );
});

describe('расчёт по авансу (EXPENSE_OVERSPEND / EXPENSE_RETURN) — снятие блокировки отчёта при отмене или отказе цепи (C28-120)', () => {
  function makeExpenseInteractor(
    payment: any,
    advancePayment: any,
    expenseChassisOverrides: Record<string, any> = {}
  ) {
    const paymentRepository = {
      findById: jest.fn(async () => payment),
      findByHash: jest.fn(async (hash: string) => (hash === advancePayment?.hash ? advancePayment : null)),
      setPaymentStatus: jest.fn(async (_id: string, status: PaymentStatusEnum) => ({ ...payment, status })),
      update: jest.fn(async (_id: string, patch: any) => ({ ...payment, ...patch })),
    } as any;
    const expenseChassis = {
      overspendItem: jest.fn(async () => undefined),
      returnItem: jest.fn(async () => undefined),
      reportItem: jest.fn(async () => undefined),
      ...expenseChassisOverrides,
    } as any;
    const stub = {} as any;
    const interactor = new GatewayInteractor(
      stub,
      paymentRepository,
      stub,
      stub,
      stub,
      stub,
      stub,
      expenseChassis,
      stub
    );
    return { interactor, paymentRepository, expenseChassis };
  }

  const advance = {
    id: 'adv-1',
    hash: 'item-hash-1',
    blockchain_data: {
      proposal_hash: 'prop-1',
      report_state: 'SETTLEMENT_PENDING',
      reported_amount: '1300.0000 RUB',
    },
  };

  it('отмена EXPENSE_OVERSPEND кассиром снимает report_state и reported_amount с платежа аванса', async () => {
    const overspend = {
      id: 'ovr-1',
      coopname: 'voskhod',
      type: PaymentTypeEnum.EXPENSE_OVERSPEND,
      direction: PaymentDirectionEnum.OUTGOING,
      status: PaymentStatusEnum.PENDING,
      quantity: 300,
      symbol: 'RUB',
      hash: 'ovr-hash',
      blockchain_data: { proposal_hash: 'prop-1', item_hash: 'item-hash-1' },
    };
    const { interactor, paymentRepository } = makeExpenseInteractor(overspend, advance);

    await interactor.setPaymentStatus({ id: 'ovr-1', status: PaymentStatusEnum.CANCELLED });

    expect(paymentRepository.update).toHaveBeenCalledWith('adv-1', {
      blockchain_data: { proposal_hash: 'prop-1' },
    });
  });

  it('отказ цепи на overspendItem (недостаточно средств) помечает платёжку FAILED и снимает report_state аванса', async () => {
    const overspend = {
      id: 'ovr-1',
      coopname: 'voskhod',
      type: PaymentTypeEnum.EXPENSE_OVERSPEND,
      direction: PaymentDirectionEnum.OUTGOING,
      status: PaymentStatusEnum.PENDING,
      quantity: 300,
      symbol: 'RUB',
      hash: 'ovr-hash',
      blockchain_data: { proposal_hash: 'prop-1', item_hash: 'item-hash-1' },
    };
    const { interactor, paymentRepository } = makeExpenseInteractor(overspend, advance, {
      overspendItem: jest.fn(async () => {
        throw new Error('BRANCH_EXPENSE_NO_FUNDS: недостаточно средств');
      }),
    });

    await interactor.setPaymentStatus({ id: 'ovr-1', status: PaymentStatusEnum.PAID });

    expect(paymentRepository.update).toHaveBeenCalledWith(
      'ovr-1',
      expect.objectContaining({ status: PaymentStatusEnum.FAILED })
    );
    expect(paymentRepository.update).toHaveBeenCalledWith('adv-1', {
      blockchain_data: { proposal_hash: 'prop-1' },
    });
  });

  it('сбой reportItem ПОСЛЕ успешного overspendItem не сбрасывает report_state аванса (защита от повторной доплаты)', async () => {
    const overspend = {
      id: 'ovr-1',
      coopname: 'voskhod',
      type: PaymentTypeEnum.EXPENSE_OVERSPEND,
      direction: PaymentDirectionEnum.OUTGOING,
      status: PaymentStatusEnum.PENDING,
      quantity: 300,
      symbol: 'RUB',
      hash: 'ovr-hash',
      blockchain_data: { proposal_hash: 'prop-1', item_hash: 'item-hash-1' },
    };
    const { interactor, paymentRepository } = makeExpenseInteractor(overspend, advance, {
      reportItem: jest.fn(async () => {
        throw new Error('network timeout');
      }),
    });

    await interactor.setPaymentStatus({ id: 'ovr-1', status: PaymentStatusEnum.PAID });

    expect(paymentRepository.update).toHaveBeenCalledWith(
      'ovr-1',
      expect.objectContaining({ status: PaymentStatusEnum.FAILED })
    );
    expect(paymentRepository.update).not.toHaveBeenCalledWith('adv-1', expect.anything());
  });
});

describe('взнос — срок оплаты трое суток по шкале времени стенда', () => {
  function depositInteractor() {
    let created: any = null;
    const paymentRepository = {
      expireOutdatedPayments: jest.fn(async () => undefined),
      findActivePendingPayment: jest.fn(async () => null),
      create: jest.fn(async (data: any) => (created = { ...data, id: 'p1' })),
      update: jest.fn(async () => null),
      findById: jest.fn(async () => created),
    } as any;
    const providerPort = { getProvider: () => ({ createPayment: async () => ({ data: {} }) }) } as any;
    const systemDomainPort = { getSettings: async () => ({ provider_name: 'qrpay' }) } as any;
    const stub = {} as any;
    const interactor = new GatewayInteractor(stub, paymentRepository, stub, providerPort, systemDomainPort, stub, stub, stub, stub);
    return { interactor, created: () => created };
  }
  const saved = process.env.STAND_DAY_SECONDS;
  afterEach(() => {
    if (saved === undefined) delete process.env.STAND_DAY_SECONDS;
    else process.env.STAND_DAY_SECONDS = saved;
  });

  it('в работе — 72 часа от создания: неоплаченный взнос истекает, а не висит «в работе» вечно', async () => {
    delete process.env.STAND_DAY_SECONDS;
    const { interactor, created } = depositInteractor();
    await interactor.createDeposit({ username: 'ivanov', quantity: 100, symbol: 'RUB' } as any);
    const p = created();
    expect(p.expired_at.getTime() - p.created_at.getTime()).toBe(72 * 60 * 60 * 1000);
  });

  it('на стенде с минутными сутками — три минуты', async () => {
    process.env.STAND_DAY_SECONDS = '60';
    const { interactor, created } = depositInteractor();
    await interactor.createDeposit({ username: 'ivanov', quantity: 100, symbol: 'RUB' } as any);
    const p = created();
    expect(p.expired_at.getTime() - p.created_at.getTime()).toBe(3 * 60 * 1000);
  });
});
