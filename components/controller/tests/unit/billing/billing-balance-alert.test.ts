jest.mock('~/config/config', () => ({
  __esModule: true,
  default: {
    coopname: 'voskhod',
    frontend_url: 'https://voskhod.coopenomics.world/',
    billing: { reserve_window_days: 30 },
  },
}));
jest.mock('~/application/provider/services/provider.service', () => ({ ProviderService: class {} }));
jest.mock('~/application/notification/services/notification-sender.service', () => ({ NotificationSenderService: class {} }));
jest.mock('@coopenomics/notifications', () => ({
  Workflows: {
    BillingBalanceLow: { id: 'nizkiy-ostatok-koshelka-chlenskih-vznosov' },
    BillingBalanceDepleted: { id: 'zakonchilis-sredstva-dlya-dokumentooborota' },
  },
}));

import {
  BillingBalanceAlertService,
  buildBillingWalletUrl,
  evaluateBalanceAlert,
  formatBalanceRub,
} from '~/application/billing/services/billing-balance-alert.service';
import { CooperativeChainStatus } from '~/domain/billing/enums/billing-statuses.enum';
import { ProviderPackageInvoiceStatus } from '~/infrastructure/billing/billing-provider.client';
import { recordingKysely, type ScriptedResult } from '../helpers/kysely-recorder';

describe('evaluateBalanceAlert — оценка остатка кошелька членских взносов', () => {
  it('остаток ниже 50 ₽ → depleted', () => {
    expect(evaluateBalanceAlert(0, undefined, 30)).toMatchObject({ level: 'depleted', balanceRub: 0, daysLeft: 0 });
    expect(evaluateBalanceAlert(49.99, undefined, 30)).toMatchObject({ level: 'depleted', daysLeft: 0 });
  });

  it('без истории списаний применяется базовый расход 50 ₽/сутки (порог 3 дня = 150 ₽)', () => {
    expect(evaluateBalanceAlert(50, undefined, 30)).toMatchObject({ level: 'low', dailySpendRub: 50, daysLeft: 1 });
    expect(evaluateBalanceAlert(100, undefined, 30)).toMatchObject({ level: 'low', dailySpendRub: 50, daysLeft: 2 });
    expect(evaluateBalanceAlert(150, undefined, 30)).toMatchObject({ level: 'low', dailySpendRub: 50, daysLeft: 3 });
    expect(evaluateBalanceAlert(151, undefined, 30)).toMatchObject({ level: 'ok', dailySpendRub: 50, daysLeft: 3 });
  });

  it('при повышенном расходе на документооборот порог 3 дней растёт пропорционально', () => {
    // 3 000 ₽ за 30 суток = 100 ₽/сутки → 3 дня = 300 ₽
    const spending = { coopname: 'partner1', spent: 3000, spanSeconds: 29 * 86_400 };
    expect(evaluateBalanceAlert(250, spending, 30)).toMatchObject({ level: 'low', dailySpendRub: 100, daysLeft: 2 });
    expect(evaluateBalanceAlert(300, spending, 30)).toMatchObject({ level: 'low', dailySpendRub: 100, daysLeft: 3 });
    expect(evaluateBalanceAlert(350, spending, 30)).toMatchObject({ level: 'ok', dailySpendRub: 100, daysLeft: 3 });
  });

  it('форматирование суммы и ссылки на кошелёк', () => {
    expect(formatBalanceRub(1300)).toBe('1 300');
    expect(formatBalanceRub(45)).toBe('45');
    expect(formatBalanceRub(12.5)).toBe('12,5');
    expect(buildBillingWalletUrl('https://voskhod.coopenomics.world/', 'voskhod')).toBe(
      'https://voskhod.coopenomics.world/voskhod/connect/overview',
    );
  });
});

describe('BillingBalanceAlertService — суточная проверка и дедупликация', () => {
  const build = (opts: {
    registry?: Array<{ coopname: string; name?: string; status: CooperativeChainStatus }>;
    wallets?: Array<{ username: string; available: string }>;
    spending?: Array<{ coopname: string; spent: number; spanSeconds: number }>;
    dbResults?: ScriptedResult[];
    probeStatus?: Record<string, ProviderPackageInvoiceStatus>;
  }) => {
    const { db, queries } = recordingKysely(opts.dbResults ?? []);
    const wallets = {
      findByWallet: jest.fn(async () => opts.wallets ?? []),
    };
    const paymentLog = {
      docflowSpentByCoopname: jest.fn(async () => opts.spending ?? []),
    };
    const providerClient = {
      isConfigured: jest.fn(() => true),
      createPackageInvoice: jest.fn(async (coopname: string) => ({
        status: opts.probeStatus?.[coopname] ?? ProviderPackageInvoiceStatus.NOT_DUE,
      })),
    };
    const providerService = {
      getCooperativesRegistry: jest.fn(async () => opts.registry ?? []),
    };
    const notifications = {
      sendNotificationToUser: jest.fn(async () => ({ ok: true })),
    };

    const svc = new BillingBalanceAlertService(
      db as any,
      wallets as any,
      paymentLog as any,
      providerClient as any,
      providerService as any,
      notifications as any,
    );
    return { svc, db, queries, providerClient, notifications };
  };

  it('шлёт low при запасе ≤ 3 дней, пропускает освобождённый кооператив (NO_PACKAGE) и оператора', async () => {
    const h = build({
      registry: [
        { coopname: 'voskhod', name: 'ВОСХОД', status: CooperativeChainStatus.ACTIVE },
        { coopname: 'pgrzosdeyuwg', name: 'Честь', status: CooperativeChainStatus.ACTIVE },
        { coopname: 'fgrtejiwnynn', name: 'Горожане', status: CooperativeChainStatus.ACTIVE },
      ],
      wallets: [
        { username: 'fgrtejiwnynn', available: '120.0000 RUB' },
        { username: 'pgrzosdeyuwg', available: '0.0000 RUB' },
      ],
      dbResults: [{ rows: [] }, {}],
      probeStatus: {
        pgrzosdeyuwg: ProviderPackageInvoiceStatus.NO_PACKAGE,
        fgrtejiwnynn: ProviderPackageInvoiceStatus.NOT_DUE,
      },
    });

    await h.svc.checkAll();

    expect(h.notifications.sendNotificationToUser).toHaveBeenCalledTimes(1);
    expect(h.notifications.sendNotificationToUser).toHaveBeenCalledWith(
      'fgrtejiwnynn',
      'nizkiy-ostatok-koshelka-chlenskih-vznosov',
      {
        coopName: 'Горожане',
        balance: '120',
        daysLeft: 2,
        walletUrl: 'https://voskhod.coopenomics.world/voskhod/connect/overview',
      },
    );
    expect(h.queries.some((q) => /insert into "billing_balance_alerts"/i.test(q.sql))).toBe(true);
  });

  it('дедупликация: повторный low не отправляется; переход low → depleted шлёт срочное один раз; повторный depleted не шлётся', async () => {
    // Уже есть low, баланс всё ещё 100 ₽ → молчим
    const repeatLow = build({
      registry: [{ coopname: 'fgrtejiwnynn', name: 'Горожане', status: CooperativeChainStatus.ACTIVE }],
      wallets: [{ username: 'fgrtejiwnynn', available: '100.0000 RUB' }],
      dbResults: [{ rows: [{ coopname: 'fgrtejiwnynn', last_level: 'low' }] }],
    });
    await repeatLow.svc.checkAll();
    expect(repeatLow.notifications.sendNotificationToUser).not.toHaveBeenCalled();
    expect(repeatLow.providerClient.createPackageInvoice).not.toHaveBeenCalled();

    // Был low, баланс упал до 20 ₽ → шлём depleted
    const toDepleted = build({
      registry: [{ coopname: 'fgrtejiwnynn', name: 'Горожане', status: CooperativeChainStatus.ACTIVE }],
      wallets: [{ username: 'fgrtejiwnynn', available: '20.0000 RUB' }],
      dbResults: [{ rows: [{ coopname: 'fgrtejiwnynn', last_level: 'low' }] }, {}],
    });
    await toDepleted.svc.checkAll();
    expect(toDepleted.notifications.sendNotificationToUser).toHaveBeenCalledTimes(1);
    expect(toDepleted.notifications.sendNotificationToUser).toHaveBeenCalledWith(
      'fgrtejiwnynn',
      'zakonchilis-sredstva-dlya-dokumentooborota',
      {
        coopName: 'Горожане',
        balance: '20',
        walletUrl: 'https://voskhod.coopenomics.world/voskhod/connect/overview',
      },
    );

    // Уже есть depleted, баланс 0 ₽ → молчим
    const repeatDepleted = build({
      registry: [{ coopname: 'fgrtejiwnynn', name: 'Горожане', status: CooperativeChainStatus.ACTIVE }],
      wallets: [],
      dbResults: [{ rows: [{ coopname: 'fgrtejiwnynn', last_level: 'depleted' }] }],
    });
    await repeatDepleted.svc.checkAll();
    expect(repeatDepleted.notifications.sendNotificationToUser).not.toHaveBeenCalled();
  });

  it('пополнение выше порога сбрасывает запись в billing_balance_alerts без обращения к провайдеру', async () => {
    const h = build({
      registry: [{ coopname: 'fgrtejiwnynn', name: 'Горожане', status: CooperativeChainStatus.ACTIVE }],
      wallets: [{ username: 'fgrtejiwnynn', available: '1300.0000 RUB' }],
      dbResults: [{ rows: [{ coopname: 'fgrtejiwnynn', last_level: 'depleted' }] }, {}],
    });

    await h.svc.checkAll();

    expect(h.notifications.sendNotificationToUser).not.toHaveBeenCalled();
    expect(h.providerClient.createPackageInvoice).not.toHaveBeenCalled();
    expect(h.queries.some((q) => /delete from "billing_balance_alerts"/i.test(q.sql))).toBe(true);
  });

  it('notifyDepletedNow: шлёт срочное уведомление при отказе кванта, но не дублирует если depleted уже отправлен', async () => {
    const first = build({
      registry: [{ coopname: 'fgrtejiwnynn', name: 'Горожане', status: CooperativeChainStatus.ACTIVE }],
      dbResults: [{ rows: [] }, {}],
    });
    await first.svc.notifyDepletedNow('fgrtejiwnynn', 15);
    expect(first.notifications.sendNotificationToUser).toHaveBeenCalledTimes(1);
    expect(first.notifications.sendNotificationToUser).toHaveBeenCalledWith(
      'fgrtejiwnynn',
      'zakonchilis-sredstva-dlya-dokumentooborota',
      {
        coopName: 'Горожане',
        balance: '15',
        walletUrl: 'https://voskhod.coopenomics.world/voskhod/connect/overview',
      },
    );

    const second = build({
      registry: [{ coopname: 'fgrtejiwnynn', name: 'Горожане', status: CooperativeChainStatus.ACTIVE }],
      dbResults: [{ rows: [{ last_level: 'depleted' }] }],
    });
    await second.svc.notifyDepletedNow('fgrtejiwnynn', 15);
    expect(second.notifications.sendNotificationToUser).not.toHaveBeenCalled();
  });
});
