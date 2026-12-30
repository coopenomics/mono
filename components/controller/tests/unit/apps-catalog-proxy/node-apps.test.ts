/**
 * Приложения каталога на узле (26.10.2026): витрина сводит каталог,
 * провайдера, оркестратор и состояние узла; подписку и отмену узел оформляет
 * сам через PROVIDER_APPS_PORT; сводка подписок и кошелёк — для показа.
 */
import { configurePlatformSettings } from '@coopenomics/extension-kit';
import { InnerAppSubscriptionStatus, type IProviderAppsPort } from '@coopenomics/innercoop';
import { NodeAppsService, installStateOf, userWalletKey } from '~/extensions/apps-catalog-proxy/application/services/node-apps.service';
import {
  CatalogAppInstallFailureReason,
  CatalogAppInstallPhase,
} from '~/extensions/apps-catalog-proxy/application/dto/apps-catalog-remote-package.dto';
import {
  SubscribePackageStatus,
  SubscriptionStateEnum,
} from '~/extensions/apps-catalog-proxy/application/dto/subscribe-package-result.dto';
import { UnsubscribePackageStatus } from '~/extensions/apps-catalog-proxy/application/dto/catalog-app-input.dto';

configurePlatformSettings({ coopname: 'romashka', blockchain: {} } as any);

const PKG = '@voskhod/demoapp';
const SUB = {
  package_id: PKG,
  status: InnerAppSubscriptionStatus.ACTIVE,
  amount_per_period: 360,
  started_at: '2026-10-23T00:00:00.000Z',
  expires_at: '2026-11-23T00:00:00.000Z',
  is_trial: false,
  trial_ends_at: null,
  next_payment_due: '2026-11-23T00:00:00.000Z',
};
const TRIAL_SUB = {
  ...SUB,
  status: InnerAppSubscriptionStatus.TRIAL,
  is_trial: true,
  trial_ends_at: '2026-11-06T00:00:00.000Z',
  expires_at: '2026-11-06T00:00:00.000Z',
};
const PUBLIC_PKG = { packageId: PKG, publisher: 'voskhod', compatibleSubnets: [], lastActiveVersion: '0.1.2' };

function harness(
  opts: {
    port?: Partial<IProviderAppsPort> | null;
    installed?: string[];
    disabled?: string[];
    rightsPending?: string[];
    operatorNode?: boolean;
    orchestratorDown?: boolean;
    schemaExcluded?: Record<string, string>;
    progress?: { installing: any[]; failures: any[] };
    registries?: { withdraw: jest.Mock; restore: jest.Mock };
  } = {},
) {
  const catalog = {
    // Ключ оператора каталога держит только узел оператора (487-37).
    hasOperatorAccess: opts.operatorNode ?? true,
    listPublicPackages: jest.fn(async () => (opts.operatorNode === false ? [] : [PUBLIC_PKG])),
    // Установленная версия — от оркестратора (487-42): у фронта в кэше она своя.
    listInstalledFrontends: jest.fn(async () => (opts.installed ?? [PKG]).map((packageId) => ({ packageId, version: '0.1.1' }))),
    // Оркестратор не ответил — null (487-42): витрина пишет «не отвечает», а не «не установлено».
    // Установленные — фронты вместе с бэкендами приложений без стола (487-48).
    tryListInstalledApps: jest.fn(async () =>
      opts.orchestratorDown ? null : (opts.installed ?? [PKG]).map((packageId) => ({
            packageId,
            version: '0.1.1',
            desk: true,
            schemaExcluded: opts.schemaExcluded?.[packageId] ?? null,
          })),
    ),
    // Права версии: оркестратор знает их после подписки, каталог — до неё.
    fetchAppRights: jest.fn(async (): Promise<any> => null),
    fetchCatalogRights: jest.fn(async (): Promise<any> => null),
    // Выключить/включить (487-42): оркестратор останавливает или запускает контейнер.
    setAppRunning: jest.fn(async (): Promise<void> => {
      if (opts.orchestratorDown) throw new Error('connect ECONNREFUSED orchestrator:4000');
    }),
    // О пакете (487-42): страница, шаги и издатель из выпуска в каталоге.
    fetchPackageAbout: jest.fn(async (): Promise<any> => null),
    // Ход установки (04.12.2026): оркестратор не ответил — пусто, как у старого оркестратора.
    tryListInstallProgress: jest.fn(async () => (opts.orchestratorDown ? { installing: [], failures: [] } : opts.progress ?? { installing: [], failures: [] })),
    // «Обновить»: оркестратор сверяет версию сразу; не ответил — исключение.
    requestUpdate: jest.fn(async (): Promise<boolean> => {
      if (opts.orchestratorDown) throw new Error('connect ECONNREFUSED orchestrator:4000');
      return true;
    }),
  };
  const state = {
    disabledPackageIds: jest.fn(async () => new Set(opts.disabled ?? [])),
    markSubscribed: jest.fn(async (packageId: string) => ({ packageId, enabled: true, config: {}, updatedAt: new Date() })),
    markUnsubscribed: jest.fn(async () => undefined),
    setEnabled: jest.fn(async (packageId: string, enabled: boolean) => ({ packageId, enabled, config: {}, updatedAt: new Date() })),
  };
  const chain = {
    // Запись кооператива в реестре (оператор и адрес сайта) и одна строка
    // кошелька кооператива в леджере оператора — по индексу.
    getSingleRow: jest.fn(async (code: string): Promise<any> =>
      code === 'ledger2'
        ? { username: 'romashka', wallet_name: 'w.wal.bill', available: '1500.0000 RUB' }
        : { parent_username: 'voskhod', announce: 'voskhod.coop' },
    ),
    // Остатки токена кооператива (accounts).
    getAllRows: jest.fn(async () => [{ balance: '144.0000 AXON' }]),
  };
  const port = opts.port === null ? undefined : ({
    listOffers: jest.fn(async () => [{ package_id: PKG, price: 360, period_days: 30, trial_days: 14 }]),
    listAppSubscriptions: jest.fn(async () => [SUB]),
    subscribe: jest.fn(async () => ({ status: 'subscribed' as const, created: true, subscription: SUB })),
    cancel: jest.fn(async () => ({ status: 'cancelled' as const, subscription: SUB })),
    listSubscriptions: jest.fn(async () => []),
    billingSummary: jest.fn(async () => null),
    ...(opts.port ?? {}),
  } as IProviderAppsPort);
  // Согласия на права ядра (487-37): у приложений этого набора запросов новых прав нет.
  const consents = {
    pendingPackageIds: jest.fn(async () => new Set<string>(opts.rightsPending ?? [])),
    forget: jest.fn(async () => undefined),
    byPackage: jest.fn(async () => null),
  };
  const service = new NodeAppsService(catalog as any, state as any, consents as any, chain as any, port, opts.registries as any);
  return { service, catalog, state, consents, chain, port };
}

describe('subscribePackage → провайдер', () => {
  it('happy: подписка оформлена у провайдера для кооператива узла — activated с датами, приложение включено', async () => {
    const registries = { withdraw: jest.fn(), restore: jest.fn() };
    const { service, port, state } = harness({ registries });
    const r = await service.subscribe(PKG);
    expect(port!.subscribe).toHaveBeenCalledWith('romashka', PKG);
    expect(state.markSubscribed).toHaveBeenCalledWith(PKG);
    expect(registries.restore).toHaveBeenCalledWith(PKG);
    expect(r).toEqual(expect.objectContaining({
      status: SubscribePackageStatus.ACTIVATED,
      state: SubscriptionStateEnum.ACTIVE,
      packageId: PKG,
      startAt: SUB.started_at,
      endAt: SUB.expires_at,
    }));
  });

  it('happy: пробный срок из публикации — activated со state=trial', async () => {
    const subscribe = jest.fn(async () => ({ status: 'subscribed' as const, created: true, subscription: TRIAL_SUB }));
    const r = await harness({ port: { subscribe } }).service.subscribe(PKG);
    expect(r.state).toBe(SubscriptionStateEnum.TRIAL);
    expect(r.endAt).toBe(TRIAL_SUB.expires_at);
  });

  it('side: действующая подписка уже есть — alreadyActive, новой строки счёта нет', async () => {
    const subscribe = jest.fn(async () => ({ status: 'subscribed' as const, created: false, subscription: SUB }));
    const r = await harness({ port: { subscribe } }).service.subscribe(PKG);
    expect(r.status).toBe(SubscribePackageStatus.ALREADY_ACTIVE);
  });

  it('break: пакет не предлагается каталогом — failed с причиной', async () => {
    const subscribe = jest.fn(async () => ({ status: 'notOffered' as const, error: 'не предлагается' }));
    const r = await harness({ port: { subscribe } }).service.subscribe(PKG);
    expect(r).toEqual(expect.objectContaining({ status: SubscribePackageStatus.FAILED, error: 'не предлагается' }));
  });

  // Оплата вперёд (слово владельца 28.11.2026): без пробного срока первый
  // месяц списывается сразу — подписка без остатка не оформляется.
  const PAID_OFFER = [{ package_id: PKG, price: 360, period_days: 30, trial_days: 0 }];

  it('happy: без пробного срока и с остатком на кошельке — подписка оформляется', async () => {
    const h = harness({ port: { listOffers: jest.fn(async () => PAID_OFFER) } });
    const r = await h.service.subscribe(PKG);
    expect(r.status).toBe(SubscribePackageStatus.ACTIVATED);
    expect(h.port!.subscribe).toHaveBeenCalledWith('romashka', PKG);
  });

  it('break: без пробного срока остатка меньше цены месяца — отказ с суммами, провайдер не вызывается', async () => {
    const h = harness({ port: { listOffers: jest.fn(async () => PAID_OFFER) } });
    h.chain.getSingleRow.mockImplementation(async (code: string) =>
      code === 'ledger2' ? { available: '100.0000 RUB' } : { parent_username: 'voskhod', announce: 'voskhod.coop' },
    );
    const r = await h.service.subscribe(PKG);
    expect(r.status).toBe(SubscribePackageStatus.FAILED);
    expect(r.error).toContain('100.00');
    expect(r.error).toContain('360.00');
    expect(h.port!.subscribe).not.toHaveBeenCalled();
    expect(h.state.markSubscribed).not.toHaveBeenCalled();
  });

  it('side: остаток покрывает цену, но не вместе с наступившими позициями счёта — отказ', async () => {
    const h = harness({
      port: {
        listOffers: jest.fn(async () => PAID_OFFER),
        billingSummary: jest.fn(async (): Promise<any> => ({ items: [{ amount: 1200, is_due: true }], next_payment_due: null })),
      },
    });
    const r = await h.service.subscribe(PKG);
    expect(r.status).toBe(SubscribePackageStatus.FAILED);
    expect(r.error).toContain('1560.00');
    // Отказ называет обе части суммы: месяц приложения и долг по счёту.
    expect(r.error).toContain('360.00');
    expect(r.error).toContain('1200.00');
    expect(h.port!.subscribe).not.toHaveBeenCalled();
  });

  // 28.11.2026: подписка на приложение за 100 ₽ просрочена, в счёте долг
  // 3 600 ₽ вместе с ней. Экран требовал 3 700 ₽ — цена считалась дважды, а
  // согласие председателя на права терялось вместе с отказом.
  it('break: подписка на пакет уже есть и не оплачена — цена второй раз не считается, отказа нет, провайдер отдаёт прежнюю подписку', async () => {
    const own = { id: 42, name: PKG, code: `catalog:${PKG}`, kind: 'time', package_id: PKG, status: InnerAppSubscriptionStatus.EXPIRED, is_trial: false, price: 360, period_days: 30, started_at: 's', expires_at: 'e', next_payment_due: null };
    const h = harness({
      port: {
        listOffers: jest.fn(async () => PAID_OFFER),
        listSubscriptions: jest.fn(async (): Promise<any> => [own]),
        billingSummary: jest.fn(async (): Promise<any> => ({ items: [{ subscription_id: 42, amount: 360, is_due: true }, { subscription_id: 1, amount: 3500, is_due: true }], next_payment_due: null })),
        subscribe: jest.fn(async (): Promise<any> => ({ status: 'subscribed', created: false, subscription: SUB })),
      },
    });
    const r = await h.service.subscribe(PKG);
    expect(r.status).toBe(SubscribePackageStatus.ALREADY_ACTIVE);
    expect(h.port!.subscribe).toHaveBeenCalledWith('romashka', PKG);
  });

  it('side: пробный срок есть или остаток не прочитан — проверка остатка не мешает подписке', async () => {
    const trial = harness();
    trial.chain.getSingleRow.mockImplementation(async (code: string) =>
      code === 'ledger2' ? { available: '0.0000 RUB' } : { parent_username: 'voskhod', announce: 'voskhod.coop' },
    );
    expect((await trial.service.subscribe(PKG)).status).toBe(SubscribePackageStatus.ACTIVATED);
    const blind = harness({ port: { listOffers: jest.fn(async () => PAID_OFFER) } });
    blind.chain.getSingleRow.mockRejectedValue(new Error('chain down'));
    expect((await blind.service.subscribe(PKG)).status).toBe(SubscribePackageStatus.ACTIVATED);
  });

  it('break: провайдер не подключён или не ответил — unavailable с причиной, без отсылки куда-либо', async () => {
    const none = await harness({ port: null }).service.subscribe(PKG);
    expect(none.status).toBe(SubscribePackageStatus.UNAVAILABLE);
    expect(none.error).toMatch(/Провайдер подключения не ответил/);
    const subscribe = jest.fn(async () => ({ status: 'unavailable' as const }));
    const r = await harness({ port: { subscribe } }).service.subscribe(PKG);
    expect(r.status).toBe(SubscribePackageStatus.UNAVAILABLE);
  });
});

describe('unsubscribePackage и переключатель', () => {
  it('happy: отмена у провайдера — cancelled; подписки не было — notSubscribed', async () => {
    const registries = { withdraw: jest.fn(), restore: jest.fn() };
    const { service, port, state } = harness({ registries });
    expect((await service.unsubscribe(PKG)).status).toBe(UnsubscribePackageStatus.CANCELLED);
    expect(port!.cancel).toHaveBeenCalledWith('romashka', PKG);
    // Стол пакета снимается в момент отписки: приложение выключается на узле сразу,
    // его объявления в реестрах (включая роли и вклады) убираются.
    expect(state.markUnsubscribed).toHaveBeenCalledWith(PKG);
    expect(registries.withdraw).toHaveBeenCalledWith(PKG);
    const cancel = jest.fn(async () => ({ status: 'notSubscribed' as const }));
    const second = harness({ port: { cancel }, registries });
    expect((await second.service.unsubscribe(PKG)).status).toBe(UnsubscribePackageStatus.NOT_SUBSCRIBED);
    expect(second.state.markUnsubscribed).toHaveBeenCalledWith(PKG);
    expect(registries.withdraw).toHaveBeenCalledTimes(2);
  });

  // Отмена (слово владельца 29.11.2026): оплаченный или пробный период
  // дорабатывает до конца, деньги не возвращаются.
  it('side: отменённая подписка с оставшимся сроком — приложение остаётся на столе, согласие на права сохраняется', async () => {
    const paidUntil = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const cancel = jest.fn(async () => ({
      status: 'cancelled' as const,
      subscription: { ...SUB, status: InnerAppSubscriptionStatus.CANCELLED, expires_at: paidUntil },
    }));
    const registries = { withdraw: jest.fn(), restore: jest.fn() };
    const { service, state, consents } = harness({ port: { cancel }, registries });
    expect((await service.unsubscribe(PKG)).status).toBe(UnsubscribePackageStatus.CANCELLED);
    expect(state.markUnsubscribed).not.toHaveBeenCalled();
    expect(registries.withdraw).not.toHaveBeenCalled();
    expect(consents.forget).not.toHaveBeenCalled();
  });

  it('break: отменённая бесплатная подписка снимается со стола сразу — оплаченного периода нет', async () => {
    const paidUntil = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const free = { ...SUB, status: InnerAppSubscriptionStatus.CANCELLED, amount_per_period: 0, expires_at: paidUntil };
    const cancel = jest.fn(async () => ({ status: 'cancelled' as const, subscription: free }));
    const { service, state } = harness({ port: { cancel } });
    await service.unsubscribe(PKG);
    expect(state.markUnsubscribed).toHaveBeenCalledWith(PKG);
  });

  it('break: отменённая подписка без оплаченного периода снимается со стола сразу', async () => {
    const unpaid = { ...SUB, status: InnerAppSubscriptionStatus.CANCELLED, expires_at: SUB.started_at }
    const cancel = jest.fn(async () => ({ status: 'cancelled' as const, subscription: unpaid }));
    const { service, state, consents } = harness({ port: { cancel } });
    await service.unsubscribe(PKG);
    expect(state.markUnsubscribed).toHaveBeenCalledWith(PKG);
    expect(consents.forget).toHaveBeenCalledWith(PKG);
  });

  it('break: провайдер не подключён — unavailable', async () => {
    expect((await harness({ port: null }).service.unsubscribe(PKG)).status).toBe(UnsubscribePackageStatus.UNAVAILABLE);
  });

  it('happy: выключение останавливает контейнер и пишется в состояние узла, подписка не трогается', async () => {
    const { service, state, port, catalog } = harness();
    expect(await service.setEnabled(PKG, false)).toBe(false);
    expect(catalog.setAppRunning).toHaveBeenCalledWith(PKG, false);
    expect(state.setEnabled).toHaveBeenCalledWith(PKG, false);
    expect(port!.cancel).not.toHaveBeenCalled();
  });

  it('happy: включение запускает контейнер снова', async () => {
    const { service, catalog } = harness();
    expect(await service.setEnabled(PKG, true)).toBe(true);
    expect(catalog.setAppRunning).toHaveBeenCalledWith(PKG, true);
  });

  it('break: оркестратор не ответил — отметка стола не меняется, председатель видит отказ', async () => {
    const { service, state } = harness({ orchestratorDown: true });
    await expect(service.setEnabled(PKG, false)).rejects.toThrow(/Оркестратор приложений не ответил/);
    expect(state.setEnabled).not.toHaveBeenCalled();
  });
});

describe('витрина приложений: цена и состояние', () => {
  it('happy: цена месяца и пробный срок — из предложения провайдера, подписка, фронт и переключатель — в строке', async () => {
    const { service, port } = harness();
    const [item] = await service.listCatalogApps(1, 50);
    expect(port!.listOffers).toHaveBeenCalledWith('romashka');
    expect(item).toEqual(expect.objectContaining({
      title: 'Demoapp',
      rubPerMonth: 360,
      trialDays: 14,
      installed: true,
      // Фронт получен — у приложения свой стол (487-48).
      hasDesk: true,
      enabled: true,
      rightsPending: false,
    }));
    expect(item.subscription).toEqual(expect.objectContaining({
      status: InnerAppSubscriptionStatus.ACTIVE,
      isTrial: false,
      nextPaymentDue: SUB.next_payment_due,
      amountPerPeriod: 360,
    }));
    expect(item.description).not.toContain('voskhod');
  });

  it('happy: пробная подписка отдаётся с датой окончания пробного срока', async () => {
    const listAppSubscriptions = jest.fn(async () => [TRIAL_SUB]);
    const [item] = await harness({ port: { listAppSubscriptions } }).service.listCatalogApps(1, 50);
    expect(item.subscription).toEqual(expect.objectContaining({ isTrial: true, trialEndsAt: TRIAL_SUB.trial_ends_at }));
  });

  it('side: выключенное на узле приложение и пакет без фронта в кэше помечены так', async () => {
    const [item] = await harness({ installed: [], disabled: [PKG] }).service.listCatalogApps(1, 50);
    expect(item.installed).toBe(false);
    expect(item.enabled).toBe(false);
  });

  it('happy: установленная версия — от оркестратора, версия в каталоге — своя; они расходятся до обновления', async () => {
    const [item] = await harness().service.listCatalogApps(1, 50);
    expect(item.installedVersion).toBe('0.1.1');
    expect(item.lastActiveVersion).toBe('0.1.2');
  });

  it('side: приложение не установлено — установленной версии нет', async () => {
    const [item] = await harness({ installed: [] }).service.listCatalogApps(1, 50);
    expect(item.installedVersion).toBeNull();
  });

  it('break: оркестратор не ответил — витрина отдаётся, состояние установки помечено неизвестным', async () => {
    const [item] = await harness({ orchestratorDown: true }).service.listCatalogApps(1, 50);
    expect(item.appsOrchestratorOnline).toBe(false);
    expect(item.installed).toBe(false);
    expect(item.installedVersion).toBeNull();
    expect(item.subscription).not.toBeNull();
  });

  it('happy: оркестратор ответил — состояние установки известно', async () => {
    const [item] = await harness().service.listCatalogApps(1, 50);
    expect(item.appsOrchestratorOnline).toBe(true);
  });

  it('break: провайдер не ответил или не подключён — ошибка, витрина без цен не отдаётся', async () => {
    await expect(harness({ port: null }).service.listCatalogApps(1, 50)).rejects.toThrow(/Провайдер подключения не ответил/);
    await expect(
      harness({ port: { listOffers: async () => null } }).service.listCatalogApps(1, 50),
    ).rejects.toThrow(/Провайдер подключения не ответил/);
  });

  it('side: пакет, который провайдер кооперативу не предлагает, в витрину не попадает', async () => {
    const items = await harness({ port: { listOffers: async () => [] } }).service.listCatalogApps(1, 50);
    expect(items).toEqual([]);
  });
});

describe('подписки и кошелёк узла у провайдера', () => {
  it('break: узел без провайдера — available=false, пусто', async () => {
    expect(await harness({ port: null }).service.nodeBilling()).toEqual(expect.objectContaining({ available: false, subscriptions: [] }));
  });

  it('happy: подписки без отменённых, итог в месяц, долг по наступившим позициям, оператор и кошелёк из цепи', async () => {
    const rows = [
      { id: 1, name: 'Хостинг', code: 'hosting', kind: 'time', package_id: null, status: InnerAppSubscriptionStatus.EXPIRED, is_trial: false, price: 3500, period_days: 30, started_at: 's', expires_at: 'e', next_payment_due: null },
      { id: 2, name: '@voskhod/demoapp', code: 'catalog:@voskhod/demoapp', kind: 'time', package_id: PKG, status: InnerAppSubscriptionStatus.TRIAL, is_trial: true, price: 360, period_days: 30, started_at: 's', expires_at: 'e', next_payment_due: 'n' },
      { id: 3, name: 'Старое', code: 'x', kind: 'time', package_id: null, status: InnerAppSubscriptionStatus.CANCELLED, is_trial: false, price: 100, period_days: 30, started_at: 's', expires_at: 'e', next_payment_due: null },
    ];
    const summary = {
      total_amount: 3860,
      currency: 'RUB',
      next_payment_due: '2026-11-06T00:00:00.000Z',
      items: [
        { subscription_id: 1, name: 'Хостинг', status: InnerAppSubscriptionStatus.EXPIRED, amount: 3500, is_due: true },
        { subscription_id: 2, name: 'demoapp', status: InnerAppSubscriptionStatus.TRIAL, amount: 360, is_due: false },
      ],
    };
    const { service, chain } = harness({ port: { listSubscriptions: async () => rows, billingSummary: async () => summary } });
    const billing = await service.nodeBilling();
    expect(billing.available).toBe(true);
    expect(billing.subscriptions.map((s) => s.id)).toEqual([1, 2]);
    expect(billing.subscriptions[1]).toEqual(expect.objectContaining({ name: 'Demoapp', packageId: PKG, isTrial: true }));
    expect(billing.monthlyTotal).toBe(3860);
    expect(billing.dueAmount).toBe(3500);
    expect(billing.nextPaymentDue).toBe(summary.next_payment_due);
    expect(billing.operator).toBe('voskhod');
    expect(billing.operatorSite).toBe('voskhod.coop');
    // Кошелёк — одной строкой по индексу byuserwallet, без чтения всей таблицы оператора.
    expect(chain.getSingleRow).toHaveBeenCalledWith(
      'ledger2', 'voskhod', 'userwallets', expect.anything(), 'secondary', 'i128',
    );
    expect(chain.getAllRows).not.toHaveBeenCalledWith('ledger2', expect.anything(), expect.anything());
    // AXON — из таблицы остатков токена кооператива, не из записи реестра.
    expect(chain.getAllRows).toHaveBeenCalledWith('eosio.token', 'romashka', 'accounts');
    expect(billing.wallet).toEqual({ membershipAvailable: '1500.0000 RUB', axonAvailable: '144.0000 AXON' });
  });

  it('side: кошелька у оператора нет (контракт стёр его при нулевом остатке) — остаток ноль', async () => {
    const { service, chain } = harness({ port: { listSubscriptions: async () => [] } });
    chain.getSingleRow.mockImplementation(async (code: string) =>
      code === 'ledger2' ? null : { parent_username: 'voskhod', announce: 'voskhod.coop' },
    );
    const billing = await service.nodeBilling();
    expect(billing.wallet?.membershipAvailable).toBe('0.0000 RUB');
  });

  it('happy: ключ индекса byuserwallet считается как combine_ids контракта', () => {
    // Ключ этой формулой нашёл строку w.wal.share / partner1 в цепи стенда (28.10.2026).
    expect(userWalletKey('w.wal.bill', 'partner1').toString()).toBe('298039959265529671673118030355775881216');
    // Старшие 64 бита — кошелёк, младшие — пайщик: перестановка дала бы другой ключ.
    expect(userWalletKey('partner1', 'w.wal.bill')).not.toBe(userWalletKey('w.wal.bill', 'partner1'));
  });

  it('side: цепь не ответила — подписки есть, кошелька нет', async () => {
    const { service, chain } = harness({ port: { listSubscriptions: async () => [] } });
    chain.getAllRows.mockRejectedValueOnce(new Error('node down'));
    const billing = await service.nodeBilling();
    expect(billing.available).toBe(true);
    expect(billing.wallet).toBeNull();
  });
});

// 487-37: ключ оператора каталога узлу кооператива не положен.
describe('витрина узла без ключа оператора каталога', () => {
  it('happy: перечень приложений — предложения провайдера; издатель — пространство имён пакета, цена и подписка на месте', async () => {
    const { service } = harness({ operatorNode: false });
    const [item] = await service.listCatalogApps(1, 50);
    expect(item).toEqual(expect.objectContaining({
      packageId: PKG,
      publisher: 'voskhod',
      lastActiveVersion: null,
      rubPerMonth: 360,
      trialDays: 14,
      installed: true,
    }));
    expect(item.subscription).not.toBeNull();
  });

  it('side: провайдер приложение не предлагает — витрина узла без ключа пуста', async () => {
    const { service } = harness({ operatorNode: false, port: { listOffers: jest.fn(async () => []) } });
    expect(await service.listCatalogApps(1, 50)).toEqual([]);
  });
});

// 03.12.2026: шлюз узла исключил приложение из схемы — страница приложения
// показывает причину вместо общей ошибки запроса.
describe('приложение вне схемы шлюза', () => {
  it('side: шлюз исключил приложение — витрина отдаёт причину', async () => {
    const reason = 'схема нарушает правило схемы платформы: Decision — тип без приставки приложения';
    const [item] = await harness({ schemaExcluded: { [PKG]: reason } }).service.listCatalogApps(1, 50);
    expect(item.schemaExcludedReason).toBe(reason);
  });

  it('happy: приложение в схеме — причины нет', async () => {
    const [item] = await harness().service.listCatalogApps(1, 50);
    expect(item.schemaExcludedReason).toBeNull();
  });

  it('side: оркестратор не ответил — причина неизвестна, поле пустое', async () => {
    const [item] = await harness({ orchestratorDown: true }).service.listCatalogApps(1, 50);
    expect(item.schemaExcludedReason).toBeNull();
  });
});

// 04.12.2026, слово владельца: обновление идёт само — стол показывает его ход;
// автоматики нет — кнопка «Обновить».
describe('ход обновления приложения на узле', () => {
  it('happy: оркестратор устанавливает новую версию — витрина отдаёт версию и шаг', async () => {
    const progress = {
      installing: [{ packageId: PKG, version: '0.1.2', phase: 'health', startedAt: '2026-12-04T14:01:08.000Z' }],
      failures: [],
    };
    const [item] = await harness({ progress }).service.listCatalogApps(1, 50);
    expect(item.installProgress).toEqual({ version: '0.1.2', phase: CatalogAppInstallPhase.HEALTH, startedAt: '2026-12-04T14:01:08.000Z' });
    expect(item.installFailure).toBeNull();
  });

  it('side: попытка не удалась — причина для председателя вместо слова оркестратора; незнакомая причина — «не названа»', async () => {
    const progress = {
      installing: [],
      failures: [
        { packageId: PKG, version: '0.1.2', reason: 'docker-pull', at: '2026-12-04T14:02:00.000Z' },
        { packageId: '@voskhod/other', version: '1.0.0', reason: 'что-то новое', at: '2026-12-04T14:02:00.000Z' },
      ],
    };
    const [item] = await harness({ progress }).service.listCatalogApps(1, 50);
    expect(item.installFailure).toEqual({ version: '0.1.2', reason: CatalogAppInstallFailureReason.DOWNLOAD, at: '2026-12-04T14:02:00.000Z' });
    expect(installStateOf(progress).failureOf.get('@voskhod/other')?.reason).toBe(CatalogAppInstallFailureReason.UNKNOWN);
  });

  it('side: узел сверяет версию по «Обновить» — версии ещё нет; незнакомый шаг читается как загрузка', () => {
    const { progressOf } = installStateOf({
      installing: [
        { packageId: PKG, version: null, phase: 'check', startedAt: 't' },
        { packageId: '@voskhod/other', version: '1.0.0', phase: 'warmup', startedAt: 't' },
      ],
      failures: [],
    });
    expect(progressOf.get(PKG)).toEqual({ version: null, phase: CatalogAppInstallPhase.CHECK, startedAt: 't' });
    expect(progressOf.get('@voskhod/other')?.phase).toBe(CatalogAppInstallPhase.PULL);
  });

  it('happy: «Обновить» — оркестратор получает просьбу сверить версию пакета', async () => {
    const { service, catalog } = harness();
    await expect(service.requestUpdate(PKG)).resolves.toBe(true);
    expect(catalog.requestUpdate).toHaveBeenCalledWith(PKG);
  });

  it('break: оркестратор не ответил на «Обновить» — отказ председателю, а не молчаливый успех', async () => {
    const { service } = harness({ orchestratorDown: true });
    await expect(service.requestUpdate(PKG)).rejects.toThrow();
  });

  it('break: оркестратора на узле нет — отказ, обновлять нечем', async () => {
    const { service, catalog } = harness();
    catalog.requestUpdate.mockResolvedValueOnce(false);
    await expect(service.requestUpdate(PKG)).rejects.toThrow();
  });
});

// 487-37: согласие председателя на права ядра приложения.
describe('права ядра приложения на узле', () => {
  it('side: запрос новых прав ждёт ответа — витрина помечает приложение', async () => {
    const [item] = await harness({ rightsPending: [PKG] }).service.listCatalogApps(1, 50);
    expect(item.rightsPending).toBe(true);
  });

  it('happy: до подписки права версии отдаёт каталог — председатель соглашается до оформления', async () => {
    const h = harness();
    h.catalog.fetchCatalogRights.mockResolvedValue({ version: '0.2.0', ports: ['document'], chainActions: ['eosio::refund'] });
    const r = await h.service.rights(PKG);
    expect(h.catalog.fetchCatalogRights).toHaveBeenCalledWith(PKG);
    expect(r.version).toBe('0.2.0');
    expect(r.requested).toEqual({ ports: ['document'], chainActions: ['eosio::refund'] });
    expect(r.granted).toEqual({ ports: [], chainActions: [] });
  });

  it('side: после подписки права берутся у оркестратора — каталог не спрашивается', async () => {
    const h = harness();
    h.catalog.fetchAppRights.mockResolvedValue({ version: '0.3.0', ports: ['chain'], chainActions: [] });
    const r = await h.service.rights(PKG);
    expect(r.version).toBe('0.3.0');
    expect(h.catalog.fetchCatalogRights).not.toHaveBeenCalled();
  });

  it('side: отмена подписки стирает согласие — при новой подписке председатель отвечает заново', async () => {
    const h = harness();
    await h.service.unsubscribe(PKG);
    expect(h.consents.forget).toHaveBeenCalledWith(PKG);
  });
});

describe('название, описание и страница приложения из выпуска издателя (487-42)', () => {
  it('happy: карточка берёт название и описание из предложения провайдера', async () => {
    const h = harness({
      port: {
        listOffers: jest.fn(async () => [
          { package_id: PKG, price: 0, period_days: 30, trial_days: 0, title: 'Информационные рассылки', description: 'Рассылки пайщикам' },
        ]),
      },
    });
    const [item] = await h.service.listCatalogApps(1, 50);
    expect(item).toMatchObject({ title: 'Информационные рассылки', description: 'Рассылки пайщикам' });
  });

  it('side: предложение без названия — название из имени пакета и общая строка описания', async () => {
    const [item] = await harness().service.listCatalogApps(1, 50);
    expect(item.title).toBeTruthy();
    expect(item.title).not.toBe(PKG);
    expect(item.description).toBeTruthy();
  });

  it('happy: о приложении — страница, шаги и издатель из каталога', async () => {
    const h = harness();
    h.catalog.fetchPackageAbout.mockResolvedValueOnce({
      version: '0.1.2',
      title: 'Информационные рассылки',
      description: 'Рассылки пайщикам',
      catalogMd: '# Рассылки',
      installMd: '1. Шаг',
      publisher: 'ПК «ВОСХОД»',
    });
    expect(await h.service.about(PKG)).toEqual({
      packageId: PKG,
      version: '0.1.2',
      title: 'Информационные рассылки',
      description: 'Рассылки пайщикам',
      catalogMd: '# Рассылки',
      installMd: '1. Шаг',
      publisher: 'ПК «ВОСХОД»',
    });
  });

  it('break: имя пакета вне формата — каталог не спрашивается; каталог недоступен — страница без текста, издатель из scope', async () => {
    const h = harness();
    const odd = await h.service.about('../admin');
    expect(h.catalog.fetchPackageAbout).not.toHaveBeenCalled();
    expect(odd.catalogMd).toBeNull();

    const down = await h.service.about(PKG);
    expect(down).toMatchObject({ catalogMd: null, installMd: null, publisher: PKG.replace(/^@/, '').split('/')[0] });
  });
});

describe('установки без председателя нет — перенос снят из ядра (задача 12, 06.12.2026)', () => {
  it('[apps.consent.break.22] break: у службы приложений узла нет установки без председателя — права приложения принимает только председатель', () => {
    const { service } = harness();
    expect((service as unknown as Record<string, unknown>).installWithoutChairman).toBeUndefined();
  });

  it('[apps.consent.side.22] side: подписка на приложение права не принимает — согласие с отметкой auto не выдаётся', async () => {
    const { service, consents } = harness();
    (consents as any).grant = jest.fn(async () => ({}));
    await service.subscribe(PKG);
    expect((consents as any).grant).not.toHaveBeenCalled();
  });
});
