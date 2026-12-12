/**
 * Порты ядра для приложений каталога в своих контейнерах (25.11.2026, 487-17).
 *
 * Приложение — чужой код на узле кооператива. Ядро открывает ему только
 * заявленные порты из белого списка, подписывает только заявленные действия
 * цепи и узнаёт пакет по токену, который стирается вместе с заявкой.
 */
import { DomainError } from '@coopenomics/extension-kit';
import {
  AppPortGrantsService,
  hashAppToken,
} from '~/extensions/apps-catalog-proxy/application/services/app-port-grants.service';
import { RemotePortsService } from '~/extensions/apps-catalog-proxy/application/services/remote-ports.service';
import {
  AppPortGrantsController,
  AppPortsController,
} from '~/extensions/apps-catalog-proxy/application/controllers/app-ports.controller';
import { AppPortGrantRecord } from '~/extensions/apps-catalog-proxy/infrastructure/records/app-port-grant.record';
import { AppRightsConsentService } from '~/extensions/apps-catalog-proxy/application/services/app-rights-consent.service';
import { configurePlatformSettings, platformSettings } from '@coopenomics/extension-kit';

configurePlatformSettings({ coopname: 'romashka', blockchain: {} } as any);

const PKG = '@voskhod/exampleapp';

/** Хранилище заявок в памяти: те же операции, что у TableStore. */
function memoryStore() {
  const rows = new Map<string, AppPortGrantRecord>();
  const match = (row: AppPortGrantRecord, where: Partial<AppPortGrantRecord>) =>
    Object.entries(where).every(([k, v]) => (row as any)[k] === v);
  return {
    rows,
    exists: jest.fn(async (where: Partial<AppPortGrantRecord>) => [...rows.values()].some((r) => match(r, where))),
    findOne: jest.fn(async (where: Partial<AppPortGrantRecord>) => [...rows.values()].find((r) => match(r, where)) ?? null),
    insert: jest.fn(async (fields: AppPortGrantRecord) => {
      rows.set(fields.packageId, { ...fields });
      return fields;
    }),
    update: jest.fn(async (where: Partial<AppPortGrantRecord>, patch: Partial<AppPortGrantRecord>) => {
      for (const row of rows.values()) if (match(row, where)) Object.assign(row, patch);
      return 1;
    }),
    delete: jest.fn(async (where: Partial<AppPortGrantRecord>) => {
      for (const [key, row] of rows) if (match(row, where)) rows.delete(key);
      return 1;
    }),
  };
}

function grantsHarness() {
  const store = memoryStore();
  return { store, grants: new AppPortGrantsService(store as any) };
}

function portsHarness(wif: string | null = '5Kwif') {
  const document = { generate: jest.fn(async () => ({ hash: 'H' })), saveData: jest.fn() };
  const cooperativeVars = { get: jest.fn(async () => ({ coopname: 'romashka', name: 'Ромашка', shortAbbr: 'ПК' })) };
  const accessToken = { identify: jest.fn(async () => ({ username: 'ant', role: 'chairman', status: 'active' })) };
  const account = {
    getDisplayName: jest.fn(async () => 'Иванов И. И.'),
    getAccount: jest.fn(async () => ({ username: 'ant' })),
    getAccounts: jest.fn(async () => ({ items: [], totalCount: 0, totalPages: 0, currentPage: 1 })),
  };
  const notification = {
    notify: jest.fn(),
    notifyUser: jest.fn(async () => ({ outboxId: 'o1' })),
    getDeliveries: jest.fn(async () => []),
  };
  const userDirectory = { findByRoles: jest.fn(async () => [{ username: 'ant', email: 'a@x', role: 'chairman' }]) };
  const chainChanges = { publishApp: jest.fn(async () => undefined) };
  const chain = {
    initialize: jest.fn(),
    transact: jest.fn(async () => ({ signatures: ['SIG_K1_x'] })),
    getSingleRow: jest.fn(async () => ({ username: 'romashka' })),
    queryRows: jest.fn(async () => []),
  };
  const vault = { getWif: jest.fn(async () => wif) };
  const integrations = { get: jest.fn((pkg: string, service: string) => (pkg === PKG && service === 'matrix' ? { homeserver_url: 'https://m' } : null)) };
  const capitalRooms = { call: jest.fn(async () => ['ant']) };
  const extensionConfig = { get: jest.fn(async () => ({ secret: 'k' })), isEnabled: jest.fn(async (name: string) => name === 'capital') };
  const ports = new RemotePortsService(
    document as any,
    cooperativeVars as any,
    accessToken as any,
    account as any,
    notification as any,
    userDirectory as any,
    chain as any,
    vault as any,
    // Токены приложений проверяет свой тест (app-session.test.ts).
    { verify: jest.fn(() => null) } as any,
    chainChanges as any,
    integrations as any,
    capitalRooms as any,
    // Порты «Карты кооператора» проверяет свой тест (coop-credential-remote.test.ts).
    {} as any,
    {} as any,
    extensionConfig as any,
    // Реестр доверенностей и карточки участков проверяют свои тесты (power-of-attorney, branch).
    {} as any,
    {} as any,
    // Порты «Стола заказов» проверяет свой тест (marketplace-remote.test.ts).
    {} as any,
    // Порты «Стола образования» проверяет свой тест (edubridge-remote.test.ts).
    {} as any,
  );
  return { extensionConfig, ports, document, cooperativeVars, accessToken, account, notification, userDirectory, chain, vault, chainChanges, integrations, capitalRooms };
}

const grant = (over: Partial<AppPortGrantRecord> = {}): AppPortGrantRecord => ({
  packageId: PKG,
  tokenHash: 'h',
  ports: ['document', 'cooperativeVars', 'chain'],
  chainActions: ['soviet::createagenda'],
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

const code = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
  } catch (e) {
    return e instanceof DomainError ? e.code : `не DomainError: ${String(e)}`;
  }
  return 'отказа нет';
};

describe('заявка приложения на порты ядра', () => {
  it('happy: выдача заводит заявку и отдаёт токен; в базе лежит только его хэш', async () => {
    const { grants, store } = grantsHarness();
    const issued = await grants.issue(PKG, { ports: ['document'], chainActions: ['soviet::createagenda'] });
    expect(issued.token).toMatch(/^apt_[0-9a-f]{64}$/);
    const row = store.rows.get(PKG)!;
    expect(row.tokenHash).toBe(hashAppToken(issued.token));
    expect(JSON.stringify(row)).not.toContain(issued.token);
    expect(row.ports).toEqual(['document']);
    expect(row.chainActions).toEqual(['soviet::createagenda']);
  });

  it('break: неизвестный порт и действие в неверной записи в заявку не попадают — опечатка манифеста не становится доступом', async () => {
    const { grants } = grantsHarness();
    const issued = await grants.issue(PKG, {
      ports: ['document', 'vault', 'нет-такого', 'document'],
      chainActions: ['soviet::createagenda', 'eosio', 'Soviet::Vote', 'a::b::c'],
    });
    expect(issued.ports).toEqual(['document']);
    expect(issued.chainActions).toEqual(['soviet::createagenda']);
  });

  it('happy: право команды моста memberTransact проходит разбор наравне с портами — без него ядро отклоняло поручения членов совета', async () => {
    const { grants } = grantsHarness();
    const issued = await grants.issue(PKG, { ports: ['memberTransact', 'document'], chainActions: [] });
    expect(issued.ports).toEqual(['document', 'memberTransact']);
  });

  it('happy: по токену находится заявка пакета', async () => {
    const { grants } = grantsHarness();
    const { token } = await grants.issue(PKG, { ports: ['document'], chainActions: [] });
    expect((await grants.byToken(token))?.packageId).toBe(PKG);
  });

  it('break: чужой токен и токен не того вида заявку не находят', async () => {
    const { grants, store } = grantsHarness();
    await grants.issue(PKG, { ports: ['document'], chainActions: [] });
    expect(await grants.byToken(`apt_${'0'.repeat(64)}`)).toBeNull();
    // Токен пайщика (JWT) в базе даже не ищется.
    store.findOne.mockClear();
    expect(await grants.byToken('eyJhbGciOiJIUzI1NiJ9.e30.x')).toBeNull();
    expect(store.findOne).not.toHaveBeenCalled();
  });

  it('side: [apps.update.side.01] обновление выпускает новый ключ рядом с прежним — прежняя версия работает с прежними правами, после подтверждения новой прежний ключ не принимается', async () => {
    const { grants, store } = grantsHarness();
    const first = await grants.issue(PKG, { ports: ['document'], chainActions: [] });
    const second = await grants.issue(PKG, { ports: ['document', 'chain'], chainActions: [] });
    expect(second.token).not.toBe(first.token);
    expect(store.rows.size).toBe(1);
    // Пока новая версия встаёт, прежняя ходит в ядро прежним ключом и только с прежними портами.
    expect((await grants.byToken(first.token))?.ports).toEqual(['document']);
    expect((await grants.byToken(second.token))?.ports).toEqual(['chain', 'document']);
    await grants.commit(PKG);
    expect(await grants.byToken(first.token)).toBeNull();
    expect((await grants.byToken(second.token))?.ports).toEqual(['chain', 'document']);
  });

  it('happy: [apps.update.happy.01] новая версия не встала — откат возвращает прежний ключ, порты и реестры; ключ невставшей версии не принимается', async () => {
    const { grants } = grantsHarness();
    const first = await grants.issue(PKG, { ports: ['document'], chainActions: ['soviet::votefor'] });
    await grants.commit(PKG);
    const store = (grants as any).store;
    await store.update({ packageId: PKG }, { registries: { documents: [1100] } });
    const second = await grants.issue(PKG, { ports: ['document', 'chain'], chainActions: [] });
    await store.update({ packageId: PKG }, { registries: { documents: [1100, 1102] } });
    expect(await grants.rollback(PKG)).toEqual({ registries: { documents: [1100] } });
    expect(await grants.byToken(second.token)).toBeNull();
    const restored = await grants.byToken(first.token);
    expect(restored?.ports).toEqual(['document']);
    expect(restored?.chainActions).toEqual(['soviet::votefor']);
    expect(restored?.previousTokenHash).toBeNull();
  });

  it('break: [apps.update.break.01] откат первой установки и повторный откат — возвращать нечего, заявка не меняется', async () => {
    const { grants } = grantsHarness();
    const { token } = await grants.issue(PKG, { ports: ['document'], chainActions: [] });
    expect(await grants.rollback(PKG)).toBeUndefined();
    expect((await grants.byToken(token))?.ports).toEqual(['document']);
    await grants.issue(PKG, { ports: ['chain'], chainActions: [] });
    expect(await grants.rollback(PKG)).toBeDefined();
    expect(await grants.rollback(PKG)).toBeUndefined();
    expect((await grants.byToken(token))?.ports).toEqual(['document']);
  });

  it('break: после снятия приложения его токен не принимается', async () => {
    const { grants } = grantsHarness();
    const { token } = await grants.issue(PKG, { ports: ['document'], chainActions: [] });
    await grants.revoke(PKG);
    expect(await grants.byToken(token)).toBeNull();
  });
});

describe('вызов порта от имени приложения', () => {
  it('happy: заявленный порт — вызов доходит до реализации ядра с теми же аргументами', async () => {
    const h = portsHarness();
    const request = { data: { registry_id: 1, coopname: 'romashka', username: 'ant' } };
    expect(await h.ports.call(grant(), 'romashka', 'document', 'generate', [request])).toEqual({ hash: 'H' });
    expect(h.document.generate).toHaveBeenCalledWith(request);
    expect(await h.ports.call(grant(), 'romashka', 'cooperativeVars', 'get', [])).toEqual(
      expect.objectContaining({ coopname: 'romashka' }),
    );
  });

  it('break: порт не заявлен пакетом — отказ APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED, реализация не вызвана', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant(), 'romashka', 'account', 'getDisplayName', ['ant']))).toBe('APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED');
    expect(h.account.getDisplayName).not.toHaveBeenCalled();
  });

  it('break: метод порта вне белого списка — отказ APPS_CATALOG_PROXY_APP_PORT_UNKNOWN, даже если у реализации он есть', async () => {
    const h = portsHarness();
    // saveData у реализации есть, но приложениям не открыт.
    expect(await code(() => h.ports.call(grant(), 'romashka', 'document', 'saveData', [{}, 1]))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    expect(h.document.saveData).not.toHaveBeenCalled();
    expect(await code(() => h.ports.call(grant(), 'romashka', 'vault', 'getWif', ['romashka']))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    // Свойства объекта (constructor, toString) методами порта не считаются.
    expect(await code(() => h.ports.call(grant(), 'romashka', 'document', 'constructor', []))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    // Имя порта — свойство объекта: прежде ответ 500 вместо 404 (находка Я21 аудита).
    expect(await code(() => h.ports.call(grant(), 'romashka', 'constructor', 'call', []))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    expect(await code(() => h.ports.call(grant(), 'romashka', 'toString', 'call', []))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
  });

  it('break: chain.initialize по сети не вызывается — ключ приложение не назначает', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant(), 'romashka', 'chain', 'initialize', ['romashka', '5Kwif']))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    expect(h.chain.initialize).not.toHaveBeenCalled();
  });
});

describe('установленные расширения кооператива для приложения', () => {
  it('happy: extensionConfig.isEnabled отвечает, установлено ли расширение', async () => {
    const h = portsHarness();
    const g = grant({ ports: ['extensionConfig'] });
    expect(await h.ports.call(g, 'romashka', 'extensionConfig', 'isEnabled', ['capital'])).toBe(true);
    expect(await h.ports.call(g, 'romashka', 'extensionConfig', 'isEnabled', ['market'])).toBe(false);
  });

  it('break: конфиг расширения (get) по сети не отдаётся; без заявки порта — отказ', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant({ ports: ['extensionConfig'] }), 'romashka', 'extensionConfig', 'get', ['capital']))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    expect(h.extensionConfig.get).not.toHaveBeenCalled();
    expect(await code(() => h.ports.call(grant({ ports: [] }), 'romashka', 'extensionConfig', 'isEnabled', ['capital']))).toBe('APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED');
  });
});

describe('адреса узла для ссылок приложения', () => {
  it('happy: node.urls отдаёт публичные адреса стола и API из настроек узла', async () => {
    const h = portsHarness();
    const urls = (await h.ports.call(grant({ ports: ['node'] }), 'romashka', 'node', 'urls', [])) as Record<string, unknown>;
    expect(Object.keys(urls).sort()).toEqual(['backendUrl', 'frontendUrl']);
  });

  it('happy: node.settings отдаёт настройки узла для каркаса расширения в контейнере приложения', async () => {
    const h = portsHarness();
    const settings = (await h.ports.call(grant({ ports: ['node'] }), 'romashka', 'node', 'settings', [])) as Record<string, unknown>;
    expect(settings).toEqual(platformSettings());
    expect(settings).toMatchObject({ coopname: 'romashka', blockchain: {} });
  });

  it('break: адреса узла без заявки порта — отказ APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant({ ports: [] }), 'romashka', 'node', 'urls', []))).toBe('APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED');
  });
});

// 30.11.2026, слово владельца (487-42): для выноса «Рассылок» приложениям
// открыты учётные записи пайщиков, письма и справочник ролей.
describe('учётные записи, письма и справочник для приложений', () => {
  const g = grant({ ports: ['account', 'notification', 'userDirectory'] });

  it('happy: перечень пайщиков, учётная запись и председатель доходят до ядра с теми же аргументами', async () => {
    const h = portsHarness();
    await h.ports.call(g, 'romashka', 'account', 'getAccounts', [{ role: 'user' }, { page: 2, limit: 50 }]);
    expect(h.account.getAccounts).toHaveBeenCalledWith({ role: 'user' }, { page: 2, limit: 50 });
    await h.ports.call(g, 'romashka', 'account', 'getAccount', ['ant']);
    expect(h.account.getAccount).toHaveBeenCalledWith('ant');
    expect(await h.ports.call(g, 'romashka', 'userDirectory', 'findByRoles', [['chairman']])).toEqual([
      { username: 'ant', email: 'a@x', role: 'chairman' },
    ]);
  });

  it('happy: письмо по сценарию кооператива и состояние доставки доходят до центра уведомлений', async () => {
    const h = portsHarness();
    await h.ports.call(g, 'romashka', 'notification', 'notifyUser', ['ant', 'pozdravlenie-s-dnem-rozhdeniya', { subject: 'С днём рождения' }]);
    expect(h.notification.notifyUser).toHaveBeenCalledWith('ant', 'pozdravlenie-s-dnem-rozhdeniya', { subject: 'С днём рождения' });
    await h.ports.call(g, 'romashka', 'notification', 'notifyUser', ['ant', 'informatsionnaya-rassylka', {}]);
    await h.ports.call(g, 'romashka', 'notification', 'getDeliveries', [['o1']]);
    expect(h.notification.getDeliveries).toHaveBeenCalledWith(['o1']);
  });

  it('break: служебный сценарий ядра — отказ APPS_CATALOG_PROXY_APP_WORKFLOW_NOT_ALLOWED, письмо не поставлено', async () => {
    const h = portsHarness();
    for (const workflow of ['vkhod-v-kabinet', 'dokument-na-podpis', '', undefined]) {
      expect(await code(() => h.ports.call(g, 'romashka', 'notification', 'notifyUser', ['ant', workflow, {}]))).toBe(
        'APPS_CATALOG_PROXY_APP_WORKFLOW_NOT_ALLOWED',
      );
    }
    expect(h.notification.notifyUser).not.toHaveBeenCalled();
  });

  it('happy: письмо о событии календаря отправляет «Стол связи»; другому пакету этот сценарий закрыт', async () => {
    const h = portsHarness();
    const chat = grant({ packageId: '@voskhod/chatcoop', ports: ['notification'] });
    await h.ports.call(chat, 'romashka', 'notification', 'notifyUser', ['ant', 'uvedomlenie-o-novom-sobytii-kalendarya-kooperativa', {}]);
    await h.ports.call(chat, 'romashka', 'notification', 'notifyUser', ['ant', 'uvedomlenie-ob-izmenenii-sobytiya-kalendarya-kooperativa', {}]);
    expect(h.notification.notifyUser).toHaveBeenCalledTimes(2);
    expect(await code(() => h.ports.call(g, 'romashka', 'notification', 'notifyUser', ['ant', 'uvedomlenie-o-novom-sobytii-kalendarya-kooperativa', {}]))).toBe(
      'APPS_CATALOG_PROXY_APP_WORKFLOW_NOT_ALLOWED',
    );
    expect(await code(() => h.ports.call(chat, 'romashka', 'notification', 'notifyUser', ['ant', 'vkhod-v-kabinet', {}]))).toBe(
      'APPS_CATALOG_PROXY_APP_WORKFLOW_NOT_ALLOWED',
    );
    expect(h.notification.notifyUser).toHaveBeenCalledTimes(2);
  });

  it('break: общий notify (любой подписчик, любой сценарий) приложению не открыт', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(g, 'romashka', 'notification', 'notify', [{}]))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    expect(h.notification.notify).not.toHaveBeenCalled();
  });

  it('break: порт не заявлен — личные данные пайщиков не отдаются', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant({ ports: ['document'] }), 'romashka', 'account', 'getAccounts', [{}]))).toBe(
      'APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED',
    );
    expect(h.account.getAccounts).not.toHaveBeenCalled();
  });
});

// 30.11.2026 (487-39, слово владельца): живое обновление экранов приложения.
describe('сигналы живого обновления приложения', () => {
  const g = grant({ packageId: '@voskhod/greetings', ports: ['liveFeed'] });

  it('happy: сигнал идёт в ленту под кодом пакета заявки, видимость — как задало приложение', async () => {
    const h = portsHarness();
    await h.ports.call(g, 'romashka', 'liveFeed', 'publish', [
      [{ table: 'greetings_templates', key: 'abc-1', staffOnly: true }, { table: 'greetings_sends', owners: ['ant'] }],
    ]);
    expect(h.chainChanges.publishApp.mock.calls).toEqual([
      ['@voskhod/greetings', { table: 'greetings_templates', key: 'abc-1', staffOnly: true, owners: [] }],
      ['@voskhod/greetings', { table: 'greetings_sends', key: '', staffOnly: false, owners: ['ant'] }],
    ]);
  });

  it('break: код другого пакета в сигнале не задать — код берётся из заявки', async () => {
    const h = portsHarness();
    await h.ports.call(g, 'romashka', 'liveFeed', 'publish', [[{ table: 'wallets', code: '@voskhod/market', packageId: 'x' }]]);
    expect(h.chainChanges.publishApp).toHaveBeenCalledWith('@voskhod/greetings', expect.objectContaining({ table: 'wallets' }));
  });

  it('break: таблица вне формата, пустой список, больше 50 изменений, владелец не учётное имя — отказ APPS_CATALOG_PROXY_APP_LIVE_FEED_INVALID', async () => {
    const h = portsHarness();
    for (const changes of [
      [{ table: 'soviet::decisions' }],
      [],
      Array.from({ length: 51 }, () => ({ table: 't' })),
      [{ table: 't', owners: ['<script>'] }],
      'greetings_templates',
    ]) {
      expect(await code(() => h.ports.call(g, 'romashka', 'liveFeed', 'publish', [changes]))).toBe('APPS_CATALOG_PROXY_APP_LIVE_FEED_INVALID');
    }
    expect(h.chainChanges.publishApp).not.toHaveBeenCalled();
  });

  it('break: порт не заявлен — сигнал не отправлен', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant({ ports: ['account'] }), 'romashka', 'liveFeed', 'publish', [[{ table: 't' }]]))).toBe(
      'APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED',
    );
  });
});

// 30.11.2026 (487-42): тема шины событий узла — право в заявке рядом с портами.
describe('темы шины событий в заявке приложения', () => {
  it('happy: темы шины остаются в заявке — согласие председателя на них то же, что на порты', async () => {
    const { grants } = grantsHarness();
    const issued = await grants.issue(PKG, { ports: ['account', 'events.core', 'events.chain', 'events.sessions'], chainActions: [] });
    // Неизвестная тема в заявку не попадает, как неизвестный порт.
    expect(issued.ports).toEqual(['account', 'events.chain', 'events.core']);
  });

  it('break: у темы шины нет методов по сети — вызов порта отклонён', async () => {
    const h = portsHarness();
    const g = grant({ ports: ['events.core'] });
    expect(await code(() => h.ports.call(g, 'romashka', 'events.core', 'read', []))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
  });
});

describe('перенос данных снят из ядра и ключи внешних служб (06.12.2026, задача 12; 02.12.2026, 487-42)', () => {
  it('break: порт legacyData.<расширение> снят — ядро отвечает «порт неизвестен» и наследнику с заявленным портом', async () => {
    const h = portsHarness();
    for (const ext of ['chatcoop', 'robot', 'trustee', 'cardcoop', 'market']) {
      const port = `legacyData.${ext}`;
      for (const method of ['describe', 'page']) {
        expect(await code(() => h.ports.call(grant({ ports: [port] }), 'romashka', port, method, []))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
      }
    }
  });

  it('break: порт данных не заявлен — отказ тот же «порт неизвестен»: снятый порт не различает пакеты', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant(), 'romashka', 'legacyData.chatcoop', 'describe', []))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    expect(await code(() => h.ports.call(grant({ ports: ['legacyData.unknown'] }), 'romashka', 'legacyData.unknown', 'describe', []))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
  });

  it('happy: порт integration.matrix отдаёт настройку службы по имени пакета заявки', async () => {
    const h = portsHarness();
    const settings = await h.ports.call(grant({ ports: ['integration.matrix'] }), 'romashka', 'integration.matrix', 'get', []);
    expect(settings).toEqual({ homeserver_url: 'https://m' });
    expect(h.integrations.get).toHaveBeenCalledWith(PKG, 'matrix');
  });

  it('break: служба не заявлена — отказ NOT_GRANTED; служба вне каталога портов (unknown) — отказ UNKNOWN; ключи не читаются', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant(), 'romashka', 'integration.matrix', 'get', []))).toBe('APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED');
    expect(await code(() => h.ports.call(grant({ ports: ['integration.unknown'] }), 'romashka', 'integration.unknown', 'get', []))).toBe('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN');
    expect(h.integrations.get).not.toHaveBeenCalled();
  });

  it('happy: порты служб проходят в заявку; снятый порт данных старой версии приложения заявка отбрасывает', async () => {
    const { grants, store } = grantsHarness();
    await grants.issue(PKG, { ports: ['legacyData.chatcoop', 'integration.livekit', 'integration.unknown'], chainActions: [] });
    expect(store.rows.get(PKG)!.ports).toEqual(['integration.livekit']);
  });
});

describe('действия цепи по просьбе приложения', () => {
  const action = (account: string, name: string) => ({
    account,
    name,
    authorization: [{ actor: 'intruder', permission: 'owner' }],
    data: { coopname: 'romashka' },
  });

  it('happy: заявленное действие — ядро берёт ключ из хранилища, ставит подписантом кооператив и проводит', async () => {
    const h = portsHarness();
    await h.ports.call(grant(), 'romashka', 'chain', 'transact', [action('soviet', 'createagenda')]);
    expect(h.vault.getWif).toHaveBeenCalledWith('romashka');
    expect(h.chain.initialize).toHaveBeenCalledWith('romashka', '5Kwif');
    expect(h.chain.transact).toHaveBeenCalledWith(
      [
        {
          account: 'soviet',
          name: 'createagenda',
          // Подписанта из запроса приложения ядро не принимает.
          authorization: [{ actor: 'romashka', permission: 'active' }],
          data: { coopname: 'romashka' },
        },
      ],
      true,
    );
  });

  it('side: broadcast=false доходит до цепи — транзакция подписана, но не отправлена', async () => {
    const h = portsHarness();
    await h.ports.call(grant(), 'romashka', 'chain', 'transact', [action('soviet', 'createagenda'), false]);
    expect(h.chain.transact).toHaveBeenCalledWith(expect.any(Array), false);
  });

  it('break: действие не заявлено — отказ APPS_CATALOG_PROXY_APP_CHAIN_ACTION_NOT_GRANTED, ключ не достаётся, в цепь ничего не идёт', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant(), 'romashka', 'chain', 'transact', [action('eosio', 'updateauth')]))).toBe(
      'APPS_CATALOG_PROXY_APP_CHAIN_ACTION_NOT_GRANTED',
    );
    expect(h.vault.getWif).not.toHaveBeenCalled();
    expect(h.chain.transact).not.toHaveBeenCalled();
  });

  it('break: в пачке одно действие не заявлено — отклонена вся пачка', async () => {
    const h = portsHarness();
    const batch = [action('soviet', 'createagenda'), action('eosio.token', 'transfer')];
    expect(await code(() => h.ports.call(grant(), 'romashka', 'chain', 'transact', [batch]))).toBe('APPS_CATALOG_PROXY_APP_CHAIN_ACTION_NOT_GRANTED');
    expect(h.chain.transact).not.toHaveBeenCalled();
  });

  it('break: пустой список действий — отказ APPS_CATALOG_PROXY_APP_CHAIN_ACTIONS_EMPTY', async () => {
    const h = portsHarness();
    expect(await code(() => h.ports.call(grant(), 'romashka', 'chain', 'transact', [[]]))).toBe('APPS_CATALOG_PROXY_APP_CHAIN_ACTIONS_EMPTY');
  });

  it('side: ключа кооператива в хранилище нет — отказ APPS_CATALOG_PROXY_APP_COOP_KEY_NOT_FOUND, действие не проводится', async () => {
    const h = portsHarness(null);
    expect(await code(() => h.ports.call(grant(), 'romashka', 'chain', 'transact', [action('soviet', 'createagenda')]))).toBe(
      'APPS_CATALOG_PROXY_APP_COOP_KEY_NOT_FOUND',
    );
    expect(h.chain.transact).not.toHaveBeenCalled();
  });

  it('happy: чтение таблицы цепи заявки на действия не требует', async () => {
    const h = portsHarness();
    const g = grant({ chainActions: [] });
    expect(await h.ports.call(g, 'romashka', 'chain', 'getSingleRow', ['registrator', 'registrator', 'coops', 'romashka'])).toEqual({
      username: 'romashka',
    });
  });
});

describe('маршруты входа портов', () => {
  function controllers(secret: string | undefined = 'node-secret') {
    const { grants } = grantsHarness();
    const h = portsHarness();
    const config = { get: (k: string) => (k === 'SERVER_SECRET' ? secret : undefined) };
    // Согласия председателя — своё хранилище той же формы, что у заявок.
    const consents = new AppRightsConsentService(memoryStore() as any);
    return {
      grants,
      consents,
      h,
      ports: new AppPortsController(grants, h.ports),
      // Объявления в реестрах ядра проверяет свой тест (app-registries.test.ts).
      admin: new AppPortGrantsController(grants, consents, config as any, { declare: jest.fn(async () => undefined), withdraw: jest.fn(async () => undefined) } as any),
    };
  }

  it('happy: оркестратор заводит заявку секретом узла, приложение вызывает порт своим токеном', async () => {
    const c = controllers();
    await c.consents.grant(PKG, { ports: ['cooperativeVars'], chainActions: [] }, 'ant');
    const issued = await c.admin.issue('node-secret', 'voskhod', 'exampleapp', { ports: ['cooperativeVars'], chain_actions: [] });
    expect(issued.ports).toEqual(['cooperativeVars']);
    const res = await c.ports.call(`Bearer ${issued.token}`, 'cooperativeVars', 'get', { args: [] });
    expect(res).toEqual({ result: expect.objectContaining({ coopname: 'romashka' }) });
  });

  it('break: без токена приложения и с неизвестным токеном — APPS_CATALOG_PROXY_APP_PORT_TOKEN_INVALID', async () => {
    const c = controllers();
    expect(await code(() => c.ports.call(undefined, 'cooperativeVars', 'get', { args: [] }))).toBe('APPS_CATALOG_PROXY_APP_PORT_TOKEN_INVALID');
    expect(await code(() => c.ports.call(`Bearer apt_${'1'.repeat(64)}`, 'cooperativeVars', 'get', { args: [] }))).toBe(
      'APPS_CATALOG_PROXY_APP_PORT_TOKEN_INVALID',
    );
  });

  it('break: заявку без секрета узла, с чужим секретом или при незаданном секрете завести нельзя', async () => {
    const c = controllers();
    expect(await code(() => c.admin.issue(undefined, 'voskhod', 'exampleapp', {}))).toBe('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
    expect(await code(() => c.admin.issue('чужой', 'voskhod', 'exampleapp', {}))).toBe('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
    expect(await code(() => c.admin.revoke('чужой', 'voskhod', 'exampleapp'))).toBe('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
    // Секрет узла не задан — пустая строка в заголовке входом не считается.
    const open = controllers(undefined);
    expect(await code(() => open.admin.issue('', 'voskhod', 'exampleapp', {}))).toBe('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
  });

  // 487-37: ключ выдаётся только в пределах согласия председателя.
  it('break: приложение просит права без согласия председателя — отказ APPS_CATALOG_PROXY_APP_CONSENT_REQUIRED, ключ не выдан, запрос записан', async () => {
    const c = controllers();
    const body = { ports: ['document'], chain_actions: ['eosio::refund'], version: '0.2.0' };
    expect(await code(() => c.admin.issue('node-secret', 'voskhod', 'exampleapp', body))).toBe('APPS_CATALOG_PROXY_APP_CONSENT_REQUIRED');
    expect(await c.grants.byPackage(PKG)).toBeNull();
    expect(await c.consents.byPackage(PKG)).toEqual(
      expect.objectContaining({ pendingVersion: '0.2.0', pendingPorts: ['document'], pendingChainActions: ['eosio::refund'], ports: [] }),
    );
  });

  it('break: приём новых прав выключен, обновление просит новое право — отказ, прежний ключ продолжает действовать', async () => {
    const c = controllers();
    await c.consents.grant(PKG, { ports: ['cooperativeVars'], chainActions: [] }, 'ant');
    await c.consents.setAutoAccept(PKG, false, 'ant');
    const first = await c.admin.issue('node-secret', 'voskhod', 'exampleapp', { ports: ['cooperativeVars'], chain_actions: [], version: '0.1.0' });
    const update = { ports: ['cooperativeVars', 'document'], chain_actions: [], version: '0.2.0' };
    expect(await code(() => c.admin.issue('node-secret', 'voskhod', 'exampleapp', update))).toBe('APPS_CATALOG_PROXY_APP_CONSENT_REQUIRED');
    const res = await c.ports.call(`Bearer ${first.token}`, 'cooperativeVars', 'get', { args: [] });
    expect(res).toEqual({ result: expect.objectContaining({ coopname: 'romashka' }) });
    expect(await code(() => c.ports.call(`Bearer ${first.token}`, 'document', 'getByHash', { args: ['H'] }))).toBe(
      'APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED',
    );
  });

  // 487-37, слово владельца 28.11.2026: новые права принимаются без подтверждения председателя.
  it('happy: после согласия председателя обновление с новым правом сразу получает ключ', async () => {
    const c = controllers();
    await c.consents.grant(PKG, { ports: ['cooperativeVars'], chainActions: [] }, 'ant');
    const update = { ports: ['cooperativeVars', 'document'], chain_actions: [], version: '0.2.0' };
    const issued = await c.admin.issue('node-secret', 'voskhod', 'exampleapp', update);
    expect(issued.ports).toEqual(['cooperativeVars', 'document']);
    expect(await c.consents.byPackage(PKG)).toEqual(expect.objectContaining({ pendingVersion: null, pendingPorts: [] }));
  });

  it('happy: после согласия председателя то же обновление получает ключ с новым правом', async () => {
    const c = controllers();
    const update = { ports: ['cooperativeVars', 'document'], chain_actions: [], version: '0.2.0' };
    expect(await code(() => c.admin.issue('node-secret', 'voskhod', 'exampleapp', update))).toBe('APPS_CATALOG_PROXY_APP_CONSENT_REQUIRED');
    await c.consents.grant(PKG, { ports: ['cooperativeVars', 'document'], chainActions: [] }, 'ant');
    const issued = await c.admin.issue('node-secret', 'voskhod', 'exampleapp', update);
    expect(issued.ports).toEqual(['cooperativeVars', 'document']);
    expect(await c.consents.byPackage(PKG)).toEqual(expect.objectContaining({ pendingVersion: null, pendingPorts: [] }));
  });

  it('side: порт вернул undefined — клиент получает явный null', async () => {
    const c = controllers();
    c.h.cooperativeVars.get.mockResolvedValueOnce(undefined as any);
    await c.consents.grant(PKG, { ports: ['cooperativeVars'], chainActions: [] }, 'ant');
    const issued = await c.admin.issue('node-secret', 'voskhod', 'exampleapp', { ports: ['cooperativeVars'] });
    expect(await c.ports.call(`Bearer ${issued.token}`, 'cooperativeVars', 'get', undefined)).toEqual({ result: null });
  });

  it('happy: снятие стирает заявку — тот же токен больше не принимается', async () => {
    const c = controllers();
    await c.consents.grant(PKG, { ports: ['cooperativeVars'], chainActions: [] }, 'ant');
    const issued = await c.admin.issue('node-secret', '@voskhod', 'exampleapp', { ports: ['cooperativeVars'] });
    await c.admin.revoke('node-secret', 'voskhod', 'exampleapp');
    expect(await code(() => c.ports.call(`Bearer ${issued.token}`, 'cooperativeVars', 'get', { args: [] }))).toBe(
      'APPS_CATALOG_PROXY_APP_PORT_TOKEN_INVALID',
    );
  });
});
