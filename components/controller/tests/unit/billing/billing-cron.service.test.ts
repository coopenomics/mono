/**
 * Хаб-крон биллинга (Epic 12/13, BILLING_HUB_MODE): за каждый активный
 * кооператив-спицу оператор списывает оплату подписок (billing::pay) и при
 * исчерпании AXON докупает пакет документооборота (billing::converttoaxn).
 *
 * Деньги списываются on-chain — поэтому здесь зафиксированы барьеры:
 *   - без срока оплаты / с нулевой суммой транзакций нет;
 *   - PAID-invoice провайдера не списывается второй раз;
 *   - журнал платежей PG — единственный источник идемпотентности: существующая
 *     запись блокирует повтор (SUBMITTED → только донести подтверждение);
 *   - доменный отказ ноды → FAILED (повтор безопасен), сетевая ошибка →
 *     запись остаётся SUBMITTING (tx могла пройти — автоповтора нет);
 *   - бак пополняется только при PENDING от провайдера; баланс бака уходит
 *     провайдеру на каждом такте бака, решение о пополнении — за ним.
 */
jest.mock('~/config/config', () => ({
  __esModule: true,
  default: {
    coopname: 'voskhod',
    blockchain: { root_govern_precision: 4, root_govern_symbol: 'RUB' },
    billing: { hub_mode: true, cron_expression: '0 * * * *', package_cron_expression: '*/5 * * * *', package_low_water_axon: 5 },
  },
}));
jest.mock('~/application/provider/services/provider.service', () => ({ ProviderService: class {} }));

import { BillingCronService } from '~/domain/billing/services/billing-cron.service';
import { BillingPaymentLogStatus } from '~/infrastructure/billing/billing-payment-log.record';

const HASH = 'a'.repeat(64);

const summary = (over: Partial<any> = {}) => ({
  coopname: 'partner1',
  period_days: 30,
  total_amount: 1500,
  currency: 'RUB',
  items: [{ subscription_id: 1, subscription_type_id: 1, subscription_type_name: 'Хостинг', status: 'ACTIVE', amount: 1500, is_free: false }],
  payment_hash: HASH,
  next_payment_due: null,
  ...over,
});

const build = (opts: {
  summary?: any;
  invoice?: any;
  packageInvoice?: any;
  axon?: number;
  begin?: any;
  payError?: Error;
} = {}) => {
  const blockchainPort = {
    pay: jest.fn(async () => {
      if (opts.payError) throw opts.payError;
      return { transaction_id: 'tx-pay' };
    }),
    convertToAxn: jest.fn(async () => ({ transaction_id: 'tx-axn' })),
    getAxonBalance: jest.fn(async () => opts.axon ?? 100),
  };
  const providerClient = {
    isConfigured: jest.fn(() => true),
    getBillingSummary: jest.fn(async () => opts.summary ?? summary()),
    createInvoice: jest.fn(async () => opts.invoice ?? { payment_hash: HASH, coopname: 'partner1', total_amount: 1500, status: 'PENDING', expires_at: '' }),
    confirmPayment: jest.fn(async () => undefined),
    createPackageInvoice: jest.fn(async () => opts.packageInvoice ?? { status: 'NO_PACKAGE' }),
    confirmTopupAxon: jest.fn(async () => undefined),
  };
  const providerService = {
    getCooperativesRegistry: jest.fn(async () => [
      { coopname: 'partner1', status: 'active' },
      { coopname: 'pending1', status: 'pending' },
    ]),
  };
  const paymentLog = {
    begin: jest.fn(async () => opts.begin ?? { started: true }),
    markSubmitted: jest.fn(async () => undefined),
    markConfirmed: jest.fn(async () => undefined),
    markFailed: jest.fn(async () => undefined),
    recordError: jest.fn(async () => undefined),
  };
  const svc = new BillingCronService(blockchainPort as any, providerClient as any, providerService as any, paymentLog as any);
  return { svc, blockchainPort, providerClient, providerService, paymentLog };
};

describe('BillingCronService — тик хаба', () => {
  it('happy: активный кооп, срок подошёл → invoice → журнал → billing::pay оператором за пайщика → confirmPayment → CONFIRMED; pending-кооп не трогается', async () => {
    const h = build();
    await h.svc.tick();

    expect(h.providerClient.getBillingSummary).toHaveBeenCalledTimes(1);
    expect(h.providerClient.getBillingSummary).toHaveBeenCalledWith('partner1');
    expect(h.providerClient.createInvoice).toHaveBeenCalledWith('partner1', [{ subscription_id: 1, period_days: 30 }]);
    // Четвёртым аргументом — за что списано: журнал единственная летопись
    // платежей, и без состава в истории у пайщика видна одна сумма.
    expect(h.paymentLog.begin).toHaveBeenCalledWith(HASH, 'partner1', '1500.0000 RUB', 'Хостинг', 'pay');
    expect(h.blockchainPort.pay).toHaveBeenCalledWith(expect.objectContaining({ coopname: 'voskhod', username: 'partner1', quantity: '1500.0000 RUB', paymentHash: HASH }));
    expect(h.paymentLog.markSubmitted).toHaveBeenCalledWith(HASH, 'tx-pay');
    expect(h.providerClient.confirmPayment).toHaveBeenCalledWith({ paymentHash: HASH, blockchainTransactionId: 'tx-pay' });
    expect(h.paymentLog.markConfirmed).toHaveBeenCalledWith(HASH);
  });

  it('side: срок оплаты в будущем / сумма 0 / все позиции free → invoice не выписывается, транзакций нет', async () => {
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString();
    for (const s of [summary({ next_payment_due: future }), summary({ total_amount: 0 }), summary({ items: [{ ...summary().items[0], is_free: true }] })]) {
      const h = build({ summary: s });
      await h.svc.tick();
      expect(h.providerClient.createInvoice).not.toHaveBeenCalled();
      expect(h.blockchainPort.pay).not.toHaveBeenCalled();
    }
  });

  it('break: провайдер вернул invoice со статусом PAID → списания нет (оплата уже зафиксирована)', async () => {
    const h = build({ invoice: { payment_hash: HASH, coopname: 'partner1', total_amount: 1500, status: 'PAID', expires_at: '' } });
    await h.svc.tick();
    expect(h.paymentLog.begin).not.toHaveBeenCalled();
    expect(h.blockchainPort.pay).not.toHaveBeenCalled();
  });

  it('break: запись по payment_hash уже SUBMITTED в журнале → второго billing::pay нет, подтверждение доносится провайдеру', async () => {
    const h = build({ begin: { started: false, existing: { status: BillingPaymentLogStatus.SUBMITTED, tx_id: 'tx-old' } } });
    await h.svc.tick();
    expect(h.blockchainPort.pay).not.toHaveBeenCalled();
    expect(h.providerClient.confirmPayment).toHaveBeenCalledWith({ paymentHash: HASH, blockchainTransactionId: 'tx-old' });
    expect(h.paymentLog.markConfirmed).toHaveBeenCalledWith(HASH);
  });

  it('break: запись SUBMITTING (платёж в полёте или crash-окно) → ни повтора, ни подтверждения — нужна сверка с чейном', async () => {
    const h = build({ begin: { started: false, existing: { status: BillingPaymentLogStatus.SUBMITTING, tx_id: null } } });
    await h.svc.tick();
    expect(h.blockchainPort.pay).not.toHaveBeenCalled();
    expect(h.providerClient.confirmPayment).not.toHaveBeenCalled();
  });

  it('break: нода отклонила pay доменно (assertion failure — нет средств на w.wal.bill) → FAILED, подтверждения нет, тик не падает', async () => {
    const h = build({ payError: new Error('assertion failure with message: недостаточно средств') });
    await expect(h.svc.tick()).resolves.toBeUndefined();
    expect(h.paymentLog.markFailed).toHaveBeenCalledWith(HASH, expect.stringContaining('assertion failure'));
    expect(h.paymentLog.markSubmitted).not.toHaveBeenCalled();
    expect(h.providerClient.confirmPayment).not.toHaveBeenCalled();
  });

  it('break: сетевая ошибка при pay → recordError, статус остаётся SUBMITTING (tx могла пройти), markFailed НЕ вызывается', async () => {
    const h = build({ payError: new Error('ECONNRESET') });
    await h.svc.tick();
    expect(h.paymentLog.recordError).toHaveBeenCalledWith(HASH, 'ECONNRESET');
    expect(h.paymentLog.markFailed).not.toHaveBeenCalled();
  });

  it('side: второй tick поверх незавершённого → пропуск (running-guard)', async () => {
    let release!: () => void;
    const h = build();
    h.providerService.getCooperativesRegistry.mockImplementationOnce(() => new Promise((r) => { release = () => r([]); }));
    const first = h.svc.tick();
    await h.svc.tick();
    expect(h.providerService.getCooperativesRegistry).toHaveBeenCalledTimes(1);
    release();
    await first;
  });

  it('break: цепь не ответила при чтении реестра коопов (таймаут RPC) → такты оплат и бака завершаются без отказа, флаги наложения сняты — контроллер не падает', async () => {
    const h = build();
    const timeout = Object.assign(new Error('Цепь временно недоступна'), { code: 'BLOCKCHAIN_UNAVAILABLE' });
    h.providerService.getCooperativesRegistry.mockRejectedValueOnce(timeout).mockRejectedValueOnce(timeout);
    await expect(h.svc.tick()).resolves.toBeUndefined();
    await expect(h.svc.tickPackages()).resolves.toBeUndefined();
    expect(h.blockchainPort.pay).not.toHaveBeenCalled();
    expect(h.blockchainPort.convertToAxn).not.toHaveBeenCalled();

    // Следующий такт снова обходит коопы: флаг running не залип после отказа.
    await h.svc.tick();
    expect(h.blockchainPort.pay).toHaveBeenCalledTimes(1);
  });
});

describe('BillingCronService — списание сразу после пополнения (27.10.2026)', () => {
  it('happy: settleCoop после пополнения списывает счёт тем же путём, что и такт: invoice → журнал → billing::pay → confirmPayment', async () => {
    const h = build();
    await h.svc.settleCoop('partner1');
    expect(h.providerClient.createInvoice).toHaveBeenCalledWith('partner1', [{ subscription_id: 1, period_days: 30 }]);
    expect(h.blockchainPort.pay).toHaveBeenCalledTimes(1);
    expect(h.providerClient.confirmPayment).toHaveBeenCalledWith({ paymentHash: HASH, blockchainTransactionId: 'tx-pay' });
  });

  it('side: такт уже идёт → settleCoop уступает ему, второго списания нет', async () => {
    const h = build();
    let release!: () => void;
    h.providerService.getCooperativesRegistry.mockImplementationOnce(() => new Promise((r) => { release = () => r([{ coopname: 'partner1', status: 'active' }]); }));
    const tick = h.svc.tick();
    await h.svc.settleCoop('partner1');
    expect(h.blockchainPort.pay).not.toHaveBeenCalled();
    release();
    await tick;
    expect(h.blockchainPort.pay).toHaveBeenCalledTimes(1);
  });

  it('break: нет средств на кошельке → settleCoop не бросает: пополнение не падает из-за списания', async () => {
    const h = build({ payError: Object.assign(new Error('assertion failure with message: недостаточно средств'), { json: { error: { what: 'assertion failure' } } }) });
    await expect(h.svc.settleCoop('partner1')).resolves.toBeUndefined();
  });

  it('side: провайдер не настроен → settleCoop молча пропускает списание, не обращаясь к провайдеру', async () => {
    const h = build();
    h.providerClient.isConfigured.mockReturnValue(false);
    await expect(h.svc.settleCoop('partner1')).resolves.toBeUndefined();
    expect(h.providerClient.getBillingSummary).not.toHaveBeenCalled();
    expect(h.blockchainPort.pay).not.toHaveBeenCalled();
  });
});

describe('BillingCronService — идентификатор транзакции', () => {
  it('break: id лежит в ответе ноды (response.transaction_id), а не в корне — иначе провайдер получает подтверждение без ссылки на цепь', async () => {
    const h = build();
    // Форма ответа wharfkit: сам результат несёт response с id.
    h.blockchainPort.pay = jest.fn(async () => ({ response: { transaction_id: 'tx-real' } })) as any;

    await h.svc.tick();

    expect(h.paymentLog.markSubmitted).toHaveBeenCalledWith(HASH, 'tx-real');
    expect(h.providerClient.confirmPayment).toHaveBeenCalledWith({
      paymentHash: HASH,
      blockchainTransactionId: 'tx-real',
    });
  });

  it('side: id в корне результата тоже читается — старую форму ответа не ломаем', async () => {
    const h = build();
    h.blockchainPort.pay = jest.fn(async () => ({ transaction_id: 'tx-flat' })) as any;

    await h.svc.tick();

    expect(h.paymentLog.markSubmitted).toHaveBeenCalledWith(HASH, 'tx-flat');
  });
});

describe('BillingCronService — классификация отказов ноды', () => {
  // Отказ, после которого транзакции в блоке точно нет, обязан помечаться FAILED:
  // только из FAILED журнал разрешает повтор. Всё, что могло пройти, остаётся
  // SUBMITTING без автоповтора — иначе списание уйдёт дважды.
  const deterministic = [
    ['лимит CPU цепи', 'transaction 81cf2406 was executing for too long 304824us reached on chain max_transaction_cpu_usage 290000us'],
    ['лимит NET', 'tx_net_usage_exceeded: transaction net usage is too high'],
    ['протухший срок', 'expired transaction: transaction expired'],
    ['assert контракта', 'assertion failure with message: walletop TRANSFER: недостаточно средств'],
  ] as const;

  it.each(deterministic)('break: %s → FAILED, повтор разрешён — иначе платёж навсегда застревает в «отправляется»', async (_name, message) => {
    const h = build({ payError: new Error(message) });

    await h.svc.tick();

    expect(h.paymentLog.markFailed).toHaveBeenCalledWith(HASH, expect.stringContaining(message.slice(0, 20)));
    expect(h.paymentLog.recordError).not.toHaveBeenCalled();
  });

  it('side: обрыв связи → запись остаётся SUBMITTING без автоповтора — транзакция могла пройти', async () => {
    const h = build({ payError: new Error('connect ECONNREFUSED 172.27.0.10:8888') });

    await h.svc.tick();

    expect(h.paymentLog.recordError).toHaveBeenCalled();
    expect(h.paymentLog.markFailed).not.toHaveBeenCalled();
  });

  it('side: дубль транзакции → НЕ отказ: цепь её уже приняла, повторять нельзя', async () => {
    const h = build({ payError: new Error('duplicate transaction 81cf2406') });

    await h.svc.tick();

    expect(h.paymentLog.markFailed).not.toHaveBeenCalled();
    expect(h.paymentLog.recordError).toHaveBeenCalled();
  });
});

describe('BillingCronService — состав платежа в журнале', () => {
  it('happy: несколько платных услуг → в журнал уходит перечень имён, бесплатные в него не попадают', async () => {
    const h = build({
      summary: summary({
        total_amount: 5160,
        items: [
          { subscription_id: 1, subscription_type_id: 1, subscription_type_name: 'Хостинг на сервере', status: 'ACTIVE', amount: 3660, is_free: false },
          { subscription_id: 2, subscription_type_id: 2, subscription_type_name: 'Поддержка', status: 'ACTIVE', amount: 1500, is_free: false },
          { subscription_id: 3, subscription_type_id: 3, subscription_type_name: 'Освобождённая услуга', status: 'ACTIVE', amount: 0, is_free: true },
        ],
      }),
    });

    await h.svc.tick();

    expect(h.paymentLog.begin).toHaveBeenCalledWith(
      HASH,
      'partner1',
      expect.any(String),
      'Хостинг на сервере, Поддержка',
      'pay',
    );
  });

  it('side: имя услуги в сводке отсутствует → журнал получает пустой состав, списание всё равно идёт', async () => {
    const h = build({
      summary: summary({
        items: [{ subscription_id: 1, subscription_type_id: 1, subscription_type_name: '', status: 'ACTIVE', amount: 1500, is_free: false }],
      }),
    });

    await h.svc.tick();

    expect(h.paymentLog.begin).toHaveBeenCalledWith(HASH, 'partner1', '1500.0000 RUB', '', 'pay');
    expect(h.blockchainPort.pay).toHaveBeenCalled();
  });
});

describe('BillingCronService — годовая оплата тарифа (16.10.2026)', () => {
  it('позиция с поздним сроком (годовая подписка) в месячный батч не входит; позиция платится за свой период', async () => {
    const h = build({
      summary: summary({
        next_payment_due: new Date(Date.now() - 60_000).toISOString(),
        items: [
          { subscription_id: 1, subscription_type_id: 1, subscription_type_name: 'Хостинг', status: 'ACTIVE', amount: 1500, is_free: false, period_days: 30, is_due: true },
          { subscription_id: 2, subscription_type_id: 4, subscription_type_name: 'Приложение', status: 'ACTIVE', amount: 33600, is_free: false, period_days: 365, is_due: false },
        ],
      }),
    });

    await h.svc.tick();

    expect(h.providerClient.createInvoice).toHaveBeenCalledWith('partner1', [{ subscription_id: 1, period_days: 30 }]);
  });

  it('годовая подписка со сроком → батч за 365 дней', async () => {
    const h = build({
      summary: summary({
        items: [{ subscription_id: 2, subscription_type_id: 4, subscription_type_name: 'Приложение', status: 'ACTIVE', amount: 33600, is_free: false, period_days: 365, is_due: true }],
      }),
    });

    await h.svc.tick();

    expect(h.providerClient.createInvoice).toHaveBeenCalledWith('partner1', [{ subscription_id: 2, period_days: 365 }]);
  });
});

describe('BillingCronService — бак AXON: объём месяца и кванты (@ant 17.10.2026)', () => {
  it('happy: такт бака передаёт баланс провайдеру; PENDING monthly → журнал → billing::converttoaxn на объём месяца → confirmTopupAxon', async () => {
    const h = build({ summary: summary({ total_amount: 0 }), axon: 3, packageInvoice: { status: 'PENDING', kind: 'monthly', payment_hash: HASH, coopname: 'partner1', total_amount: 1500, expires_at: '' } });
    await h.svc.tickPackages();
    expect(h.providerClient.createPackageInvoice).toHaveBeenCalledWith('partner1', 3);
    expect(h.blockchainPort.convertToAxn).toHaveBeenCalledWith({ username: 'partner1', quantity: '1500.0000 RUB', paymentHash: HASH });
    expect(h.providerClient.confirmTopupAxon).toHaveBeenCalledWith({ paymentHash: HASH, blockchainTransactionId: 'tx-axn', coopname: 'partner1', amountRub: 1500 });
    expect(h.paymentLog.markConfirmed).toHaveBeenCalledWith(HASH);
  });

  it('side: квант — PENDING quant на 50 ₽ при баке ниже кванта; провайдер опрашивается и при полном баке, NOT_DUE → конвертации нет', async () => {
    const quant = build({ summary: summary({ total_amount: 0 }), axon: 2, packageInvoice: { status: 'PENDING', kind: 'quant', payment_hash: HASH, coopname: 'partner1', total_amount: 50, expires_at: '' } });
    await quant.svc.tickPackages();
    expect(quant.blockchainPort.convertToAxn).toHaveBeenCalledWith({ username: 'partner1', quantity: '50.0000 RUB', paymentHash: HASH });

    const full = build({ summary: summary({ total_amount: 0 }), axon: 140, packageInvoice: { status: 'NOT_DUE' } });
    await full.svc.tickPackages();
    expect(full.providerClient.createPackageInvoice).toHaveBeenCalledWith('partner1', 140);
    expect(full.blockchainPort.convertToAxn).not.toHaveBeenCalled();
    expect(full.paymentLog.begin).not.toHaveBeenCalled();
  });

  it('break: есть неоплаченный счёт за подписки → бак ждёт: провайдер о пакете не спрашивается, конвертации нет (сначала счёт, слово владельца 27.10.2026)', async () => {
    const h = build({ summary: summary(), axon: 3, packageInvoice: { status: 'PENDING', kind: 'monthly', payment_hash: HASH, coopname: 'partner1', total_amount: 1500, expires_at: '' } });
    await h.svc.tickPackages();
    expect(h.providerClient.createPackageInvoice).not.toHaveBeenCalled();
    expect(h.blockchainPort.convertToAxn).not.toHaveBeenCalled();
    expect(h.paymentLog.begin).not.toHaveBeenCalled();
  });

  it('side: такт оплат бак не трогает — у бака свой такт', async () => {
    const h = build({ summary: summary({ total_amount: 0 }), axon: 3, packageInvoice: { status: 'PENDING', kind: 'quant', payment_hash: HASH, coopname: 'partner1', total_amount: 50, expires_at: '' } });
    await h.svc.tick();
    expect(h.providerClient.createPackageInvoice).not.toHaveBeenCalled();
  });

  it('break: провайдер ответил BLOCKED (cooldown) или NO_PACKAGE → конвертации нет; уведомление кооперативу — зона провайдера', async () => {
    for (const inv of [{ status: 'BLOCKED', reason: 'cooldown' }, { status: 'NO_PACKAGE' }]) {
      const h = build({ summary: summary({ total_amount: 0 }), axon: 3, packageInvoice: inv });
      await h.svc.tickPackages();
      expect(h.blockchainPort.convertToAxn).not.toHaveBeenCalled();
      expect(h.paymentLog.begin).not.toHaveBeenCalled();
    }
  });

  it('break: package-invoice с отрицательной или нечисловой суммой → конвертации и записи журнала нет', async () => {
    for (const total_amount of [-50, 0, '1500']) {
      const h = build({
        summary: summary({ total_amount: 0 }),
        axon: 2,
        packageInvoice: { status: 'PENDING', kind: 'quant', payment_hash: HASH, coopname: 'partner1', total_amount },
      });
      await h.svc.tickPackages();
      expect(h.blockchainPort.convertToAxn).not.toHaveBeenCalled();
      expect(h.paymentLog.begin).not.toHaveBeenCalled();
    }
  });
});

// 28.11.2026, слово владельца: «если ресурсов не хватает, весь кооператив сидит
// пять минут ждёт… надо сразу». Бак пополняется вне планового такта: по запросу
// узла кооператива и по изменению остатка AXON в цепи.
describe('BillingCronService — внеочередное пополнение бака', () => {
  const QUANT = { status: 'PENDING', kind: 'quant', payment_hash: HASH, coopname: 'partner1', total_amount: 50, expires_at: '' };
  const tank = (over: Partial<Parameters<typeof build>[0]> = {}) =>
    build({ summary: summary({ total_amount: 0 }), axon: 2, packageInvoice: QUANT, ...over });

  it('happy: запрос узла кооператива — бак пополняется квантом сразу, тем же путём, что плановый такт', async () => {
    const h = tank();
    expect(await h.svc.topUpTankNow('partner1')).toBe(true);
    expect(h.providerClient.createPackageInvoice).toHaveBeenCalledWith('partner1', 2);
    expect(h.blockchainPort.convertToAxn).toHaveBeenCalledWith({ username: 'partner1', quantity: '50.0000 RUB', paymentHash: HASH });
    expect(h.providerClient.confirmTopupAxon).toHaveBeenCalledTimes(1);
  });

  it('happy: остаток AXON кооператива в цепи ниже порога — бак пополняется по событию', async () => {
    const h = tank();
    await h.svc.onTankBalance('partner1', 1.5);
    expect(h.blockchainPort.convertToAxn).toHaveBeenCalledTimes(1);
  });

  it('side: остаток не ниже порога — проверка бака не идёт вовсе', async () => {
    const h = tank();
    await h.svc.onTankBalance('partner1', 5);
    await h.svc.onTankBalance('partner1', 140);
    expect(h.providerClient.getBillingSummary).not.toHaveBeenCalled();
    expect(h.providerService.getCooperativesRegistry).not.toHaveBeenCalled();
  });

  it('break: бак пополняется только действующему кооперативу сети — ожидающий, посторонний аккаунт и сам хаб не пополняются', async () => {
    const h = tank();
    expect(await h.svc.topUpTankNow('pending1')).toBe(false);
    expect(await h.svc.topUpTankNow('stranger')).toBe(false);
    expect(await h.svc.topUpTankNow('voskhod')).toBe(false);
    expect(await h.svc.topUpTankNow('')).toBe(false);
    expect(h.blockchainPort.convertToAxn).not.toHaveBeenCalled();
  });

  it('break: частые запросы одного кооператива — проверка бака одна на промежуток, провайдер не опрашивается на каждый', async () => {
    const h = tank({ packageInvoice: { status: 'BLOCKED', reason: 'cooldown' } });
    expect(await h.svc.topUpTankNow('partner1')).toBe(false);
    expect(await h.svc.topUpTankNow('partner1')).toBe(false);
    await h.svc.onTankBalance('partner1', 0);
    expect(h.providerClient.createPackageInvoice).toHaveBeenCalledTimes(1);
  });

  it('side: два одновременных запроса ждут одну проверку — второго списания нет', async () => {
    const h = tank();
    const [a, b] = await Promise.all([h.svc.topUpTankNow('partner1'), h.svc.topUpTankNow('partner1')]);
    expect([a, b]).toEqual([true, true]);
    expect(h.blockchainPort.convertToAxn).toHaveBeenCalledTimes(1);
  });

  it('break: счёт за подписки не оплачен либо провайдер отказал — бак не пополняется, запрос отвечает отказом', async () => {
    const due = tank({ summary: summary() });
    expect(await due.svc.topUpTankNow('partner1')).toBe(false);
    expect(due.providerClient.createPackageInvoice).not.toHaveBeenCalled();

    const blocked = tank({ packageInvoice: { status: 'NOT_DUE' } });
    expect(await blocked.svc.topUpTankNow('partner1')).toBe(false);
    expect(blocked.blockchainPort.convertToAxn).not.toHaveBeenCalled();
  });

  it('break: цепь не ответила при чтении реестра кооперативов — запрос отвечает отказом, отказ наружу не выходит', async () => {
    const h = tank();
    h.providerService.getCooperativesRegistry.mockRejectedValue(new Error('rpc timeout'));
    await expect(h.svc.topUpTankNow('partner1')).resolves.toBe(false);
  });

  it('break: мусорные и неактивные имена не копятся в памяти пауз и не дёргают реестр кооперативов', async () => {
    const h = tank();
    for (let i = 0; i < 60; i++) {
      const name = `spam${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`;
      expect(await h.svc.topUpTankNow(name)).toBe(false);
    }
    expect((h.svc as any).tankCheckedAt.size).toBe(0);
    expect(h.providerService.getCooperativesRegistry).toHaveBeenCalledTimes(1);

    const invalid = tank();
    expect(await invalid.svc.topUpTankNow('BAD NAME!')).toBe(false);
    expect(await invalid.svc.topUpTankNow('a'.repeat(14))).toBe(false);
    expect(invalid.providerService.getCooperativesRegistry).not.toHaveBeenCalled();
    expect((invalid.svc as any).tankCheckedAt.size).toBe(0);
  });

  it('side: параллельные запросы при пустом списке кооперативов читают реестр цепи один раз', async () => {
    const h = tank();
    let release!: () => void;
    h.providerService.getCooperativesRegistry.mockImplementationOnce(
      () => new Promise((resolve) => { release = () => resolve([{ coopname: 'partner1', status: 'active' }]); }),
    );
    const first = h.svc.topUpTankNow('partner1');
    const second = h.svc.topUpTankNow('other1');
    expect(h.providerService.getCooperativesRegistry).toHaveBeenCalledTimes(1);
    release();
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(false);
    expect(h.blockchainPort.convertToAxn).toHaveBeenCalledTimes(1);
  });
});
