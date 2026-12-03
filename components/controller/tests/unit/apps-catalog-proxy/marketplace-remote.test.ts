/**
 * Порты ядра для «Стола заказов» в своём контейнере (03.12.2026, 487-46).
 *
 * Приложение зовёт те же порты, что расширение в монолите. Порты дают доступ
 * к кассе, кошелькам и подписи программ, поэтому ядро отвечает на них только
 * пакету «Стола заказов» и только в пределах его заявки.
 */
import { DomainError, configurePlatformSettings } from '@coopenomics/extension-kit';
import { RemotePortsService } from '~/extensions/apps-catalog-proxy/application/services/remote-ports.service';
import {
  MARKETPLACE_REMOTE_PACKAGES,
  MARKETPLACE_REMOTE_PORTS,
  MarketplaceRemote,
} from '~/extensions/apps-catalog-proxy/application/services/marketplace.remote';
import { REMOTE_PORTS, isWorkflowAllowed } from '~/extensions/apps-catalog-proxy/application/services/remote-ports.catalog';
import { Workflows } from '@coopenomics/notifications';
import { AppPortGrantRecord } from '~/extensions/apps-catalog-proxy/infrastructure/records/app-port-grant.record';

configurePlatformSettings({ coopname: 'voskhod', blockchain: {} } as any);

const MKT = '@voskhod/marketplace';

function harness() {
  const document = { saveData: jest.fn(async () => ({ hash: 'H' })) };
  const ledger2History = {
    getAccounts: jest.fn(async () => []),
    getWallets: jest.fn(async () => []),
    getHistory: jest.fn(async () => ({ items: [], total: 0 })),
  };
  const paymentDesk = {
    confirmers: jest.fn(async () => ['ant']),
    registerPayoutRequest: jest.fn(async (input: unknown) => ({ hash: 'P1', input })),
  };
  const powersOfAttorney = { listLapsedAuthorities: jest.fn(async () => []), register: jest.fn() };
  const userWallet = { findByUsername: jest.fn(async () => [{ username: 'ivan' }]) };
  const chain = { getAllRows: jest.fn(async () => [{ id: 1 }]), initialize: jest.fn() };
  const marketplace = new MarketplaceRemote(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    document as any,
    {} as any,
    ledger2History as any,
    {} as any,
    paymentDesk as any,
    {} as any,
    powersOfAttorney as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    userWallet as any,
    {} as any,
  );
  const ports = new RemotePortsService(
    {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
    chain as any,
    {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
    marketplace,
  );
  return { ports, marketplace, document, ledger2History, paymentDesk, powersOfAttorney, userWallet, chain };
}

const grant = (over: Partial<AppPortGrantRecord> = {}): AppPortGrantRecord => ({
  packageId: MKT,
  tokenHash: 'h',
  ports: ['paymentDesk', 'ledger2History', 'documentData', 'coopAuthorities', 'userWallet', 'chain'],
  chainActions: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
  throw new Error('вызов прошёл, ожидался отказ');
}

describe('порты «Стола заказов» по сети', () => {
  it('happy: заявленный порт пакета «Стола заказов» доходит до реализации ядра с теми же аргументами', async () => {
    const { ports, paymentDesk } = harness();
    const input = { coopname: 'voskhod', username: 'ivan', quantity: '10.0000 RUB' };
    await expect(ports.call(grant(), 'voskhod', 'paymentDesk', 'registerPayoutRequest', [input])).resolves.toEqual({ hash: 'P1', input });
    expect(paymentDesk.registerPayoutRequest).toHaveBeenCalledWith(input);
  });

  it('break: другой пакет, заявивший тот же порт, получает отказ APPS_CATALOG_PROXY_APP_PORT_PACKAGE_ONLY — касса не вызвана', async () => {
    const { ports, paymentDesk } = harness();
    const code = await refusal(ports.call(grant({ packageId: '@voskhod/exampleapp' }), 'voskhod', 'paymentDesk', 'confirmers', []));
    expect(code).toBe('APPS_CATALOG_PROXY_APP_PORT_PACKAGE_ONLY');
    expect(paymentDesk.confirmers).not.toHaveBeenCalled();
  });

  it('break: порт не заявлен пакетом «Стола заказов» — отказ APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED', async () => {
    const { ports, paymentDesk } = harness();
    const code = await refusal(ports.call(grant({ ports: ['ledger2History'] }), 'voskhod', 'paymentDesk', 'confirmers', []));
    expect(code).toBe('APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED');
    expect(paymentDesk.confirmers).not.toHaveBeenCalled();
  });

  it('break: метод реализации вне перечня порта не открывается — отказ APPS_CATALOG_PROXY_APP_PORT_UNKNOWN', async () => {
    const { ports, powersOfAttorney } = harness();
    const code = await refusal(ports.call(grant(), 'voskhod', 'coopAuthorities', 'register', [{}]));
    expect(code).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    expect(powersOfAttorney.register).not.toHaveBeenCalled();
  });

  it('side: даты фильтра истории ledger2 приходят строками ISO — ядро получает Date', async () => {
    const { ports, ledger2History } = harness();
    const filter = { coopname: 'voskhod', dateFrom: '2026-12-01T00:00:00.000Z', dateTo: '2026-12-03T00:00:00.000Z', limit: 10 };
    await ports.call(grant(), 'voskhod', 'ledger2History', 'getHistory', [filter]);
    const passed = ledger2History.getHistory.mock.calls[0][0] as any;
    expect(passed.dateFrom).toBeInstanceOf(Date);
    expect(passed.dateFrom.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(passed.dateTo).toBeInstanceOf(Date);
    expect(passed.limit).toBe(10);
  });

  it('side: фильтр истории без дат проходит без полей дат', async () => {
    const { ports, ledger2History } = harness();
    await ports.call(grant(), 'voskhod', 'ledger2History', 'getHistory', [{ coopname: 'voskhod' }]);
    expect(ledger2History.getHistory).toHaveBeenCalledWith({ coopname: 'voskhod' });
  });

  it('happy: данные документа — метод saveData порта документов под именем documentData', async () => {
    const { ports, document } = harness();
    await expect(ports.call(grant(), 'voskhod', 'documentData', 'saveData', [{ a: 1 }, 1102])).resolves.toEqual({ hash: 'H' });
    expect(document.saveData).toHaveBeenCalledWith({ a: 1 }, 1102);
  });

  it('happy: полномочия с истёкшим сроком — метод listLapsedAuthorities порта доверенностей ядра', async () => {
    const { ports, powersOfAttorney } = harness();
    await ports.call(grant(), 'voskhod', 'coopAuthorities', 'listLapsedAuthorities', ['voskhod']);
    expect(powersOfAttorney.listLapsedAuthorities).toHaveBeenCalledWith('voskhod');
  });

  it('happy: chain.getAllRows открыт по сети для малых таблиц; chain.initialize — нет', async () => {
    const { ports, chain } = harness();
    await expect(ports.call(grant(), 'voskhod', 'chain', 'getAllRows', ['marketplace', 'voskhod', 'periods'])).resolves.toEqual([{ id: 1 }]);
    expect(chain.getAllRows).toHaveBeenCalledWith('marketplace', 'voskhod', 'periods');
    expect(await refusal(ports.call(grant(), 'voskhod', 'chain', 'initialize', ['voskhod', '5K']))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    expect(chain.initialize).not.toHaveBeenCalled();
  });

  it('side: каждый порт «Стола заказов» входит в общий каталог портов с тем же перечнем методов', () => {
    for (const [port, methods] of Object.entries(MARKETPLACE_REMOTE_PORTS)) {
      expect((REMOTE_PORTS as Record<string, readonly string[]>)[port]).toEqual(methods);
    }
    expect([...MARKETPLACE_REMOTE_PACKAGES]).toEqual([MKT]);
  });

  it('break: ключ кооператива по сети не отдаётся — порта vault в каталоге нет', () => {
    expect(Object.keys(REMOTE_PORTS)).not.toContain('vault');
  });

  it('side: письма «Стола заказов» отправляет только его пакет', () => {
    expect(isWorkflowAllowed(MKT, Workflows.MarketplaceAidCouncilDecided.id)).toBe(true);
    expect(isWorkflowAllowed('@voskhod/exampleapp', Workflows.MarketplaceAidCouncilDecided.id)).toBe(false);
  });
});
