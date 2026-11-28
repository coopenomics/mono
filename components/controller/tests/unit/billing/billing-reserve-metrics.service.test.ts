/**
 * Запас членского кошелька в сутках — вход тревоги о деньгах кооператива.
 * Прежняя тревога смотрела на остаток AXON (хаб держит там 2–7) и горела
 * постоянно; новая опирается на остаток w.wal.bill и фактический расход по
 * журналу платежей хаба (Горожане, 28.11.2026).
 */
import { register } from 'prom-client';
import {
  BillingReserveMetricsService,
  estimateReserve,
} from '~/application/billing/services/billing-reserve-metrics.service';

jest.mock('~/config/config', () => ({
  __esModule: true,
  default: {
    coopname: 'voskhod',
    billing: { package_cron_expression: '*/5 * * * *', reserve_window_days: 30 },
  },
}));

const DAY = 86_400;

const value = async (name: string, member?: string) => {
  const metric = (await register.getMetricsAsJSON()).find((m) => m.name === name) as any;
  const row = metric?.values.find((v: any) => (member ? v.labels.member === member : true));
  return row?.value;
};

const build = (wallets: Array<{ username: string; available: string }>, spending: any[] | Error) => {
  const repo = { findByWallet: jest.fn(async () => wallets) };
  const log = {
    spentByCoopname: jest.fn(async () => {
      if (spending instanceof Error) throw spending;
      return spending;
    }),
  };
  return { svc: new BillingReserveMetricsService(repo as any, log as any), repo, log };
};

describe('estimateReserve', () => {
  it('happy: Горожане — 950 ₽ и восемь квантов по 50 ₽ за 6,4 суток → около 54 ₽ в сутки и 17,6 суток', () => {
    const r = estimateReserve(950, { coopname: 'fgrtejiwnynn', spent: 400, spanSeconds: 6.4 * DAY }, 30);
    expect(r.dailySpend).toBeCloseTo(400 / 7.4, 6);
    expect(r.days).toBeCloseTo(950 / (400 / 7.4), 6);
  });

  it('side: один квант только что → расход за одни сутки, а не за окно', () => {
    const r = estimateReserve(1300, { coopname: 'c', spent: 50, spanSeconds: 0 }, 30);
    expect(r).toEqual({ balance: 1300, dailySpend: 50, days: 26 });
  });

  it('side: первая запись старше окна не бывает, но делитель всё равно не больше окна', () => {
    const r = estimateReserve(300, { coopname: 'c', spent: 1500, spanSeconds: 45 * DAY }, 30);
    expect(r.dailySpend).toBe(50);
    expect(r.days).toBe(6);
  });

  it('break: расхода нет (нет записей или сумма 0) → срок не определён', () => {
    expect(estimateReserve(950, undefined, 30)).toEqual({ balance: 950, dailySpend: 0, days: null });
    expect(estimateReserve(950, { coopname: 'c', spent: 0, spanSeconds: DAY }, 30).days).toBeNull();
  });

  it('break: кошелёк пуст, а расход есть → ноль суток', () => {
    expect(estimateReserve(0, { coopname: 'c', spent: 100, spanSeconds: DAY }, 30).days).toBe(0);
  });
});

describe('BillingReserveMetricsService.refresh', () => {
  beforeEach(() => register.resetMetrics());

  it('happy: остаток из зеркала кошельков оператора, расход из журнала по окну конфига', async () => {
    const h = build(
      [{ username: 'fgrtejiwnynn', available: '950.0000 RUB' }],
      [{ coopname: 'fgrtejiwnynn', spent: 400, spanSeconds: 6.4 * DAY }],
    );
    await h.svc.refresh();
    expect(h.repo.findByWallet).toHaveBeenCalledWith('voskhod', 'w.wal.bill');
    expect(h.log.spentByCoopname).toHaveBeenCalledWith(30);
    expect(await value('coop_billing_wallet_rub', 'fgrtejiwnynn')).toBe(950);
    expect(await value('coop_billing_daily_spend_rub', 'fgrtejiwnynn')).toBeCloseTo(400 / 7.4, 6);
    expect(await value('coop_billing_reserve_days', 'fgrtejiwnynn')).toBeCloseTo(950 / (400 / 7.4), 6);
    expect(await value('coop_billing_reserve_last_success_timestamp_seconds')).toBeGreaterThan(0);
  });

  it('break: строки кошелька нет (контракт стёр пустой), расход есть → остаток 0 и запас 0 суток', async () => {
    const h = build([], [{ coopname: 'emptycoop', spent: 50, spanSeconds: 0 }]);
    await h.svc.refresh();
    expect(await value('coop_billing_wallet_rub', 'emptycoop')).toBe(0);
    expect(await value('coop_billing_reserve_days', 'emptycoop')).toBe(0);
  });

  it('side: кошелёк без расхода → остаток есть, ряда запаса нет', async () => {
    const h = build([{ username: 'idlecoop', available: '4000.0000 RUB' }], []);
    await h.svc.refresh();
    expect(await value('coop_billing_wallet_rub', 'idlecoop')).toBe(4000);
    expect(await value('coop_billing_reserve_days', 'idlecoop')).toBeUndefined();
  });

  it('side: кооператив пропал из обоих списков → его ряды удаляются из выдачи', async () => {
    const h = build([{ username: 'gone', available: '10.0000 RUB' }], [{ coopname: 'gone', spent: 50, spanSeconds: 0 }]);
    await h.svc.refresh();
    h.repo.findByWallet.mockResolvedValueOnce([]);
    h.log.spentByCoopname.mockResolvedValueOnce([]);
    await h.svc.refresh();
    expect(await value('coop_billing_wallet_rub', 'gone')).toBeUndefined();
    expect(await value('coop_billing_reserve_days', 'gone')).toBeUndefined();
  });

  it('break: база не ответила → прежние значения остаются, время успеха не двигается, отказ не выходит наружу', async () => {
    const h = build([{ username: 'c1', available: '100.0000 RUB' }], [{ coopname: 'c1', spent: 50, spanSeconds: 0 }]);
    await h.svc.refresh();
    const before = await value('coop_billing_reserve_last_success_timestamp_seconds');
    h.log.spentByCoopname.mockRejectedValueOnce(new Error('connection refused'));
    await expect(h.svc.refresh()).resolves.toBeUndefined();
    expect(await value('coop_billing_reserve_days', 'c1')).toBe(2);
    expect(await value('coop_billing_reserve_last_success_timestamp_seconds')).toBe(before);
  });
});
