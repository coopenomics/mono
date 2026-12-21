/**
 * Изолированная рамка приложения каталога (487-18): разбор описателя фронта и
 * сообщений моста. Обе стороны составил недоверенный код издателя — стол
 * исполняет только то, что прошло проверку.
 */
import { describe, expect, it } from 'vitest';
import { BRIDGE_MARK, BridgeActionVariant, BridgeEvent, actionPressEvent, bridgeEvent, embedSource, liveTableRef, navigateTarget, packageCoords, parseBridgeRequest, withFramePolicy } from 'src/widgets/IsolatedAppFrame/model/bridge';
import { parseFrameDescriptor, requireFrameDescriptor } from 'src/widgets/IsolatedAppFrame/model/descriptor';
import { coreOperationFields, isAllowedCoreRequest } from 'src/widgets/IsolatedAppFrame/model/core-operations';

const HASH = 'a'.repeat(64);
const msg = (over: Record<string, unknown>) => ({ coopBridge: BRIDGE_MARK, id: 1, method: 'init', params: {}, ...over });

describe('мост стола: разбор сообщения рамки', () => {
  it('happy: init — команда без параметров, лишние поля отброшены', () => {
    expect(parseBridgeRequest(msg({ params: { evil: 1 } }))).toEqual({ id: 1, method: 'init', params: {} });
  });

  it('happy: graphql — запрос и переменные; переменных нет — пустой объект', () => {
    expect(parseBridgeRequest(msg({ method: 'graphql', params: { query: '{ a }', variables: { x: 1 }, token: 'украсть' } }))).toEqual({
      id: 1,
      method: 'graphql',
      params: { query: '{ a }', variables: { x: 1 } },
    });
    expect(parseBridgeRequest(msg({ method: 'graphql', params: { query: '{ a }' } }))).toMatchObject({ params: { variables: {} } });
  });

  it('happy: sign — только хэш документа, приведённый к верхнему регистру', () => {
    expect(parseBridgeRequest(msg({ method: 'sign', params: { hash: HASH, html: '<b>подмена</b>', document: {} } }))).toEqual({
      id: 1,
      method: 'sign',
      params: { hash: HASH.toUpperCase() },
    });
  });

  it.each(['getMemberToken', 'eval', 'setToken', ''])('break: команда «%s» вне перечня — отказ с её именем', (method) => {
    expect(parseBridgeRequest(msg({ method }))).toEqual({ refusal: 'unknownMethod', id: 1, method });
  });

  it('break: sign без хэша, с хэшем неверной длины и с документом вместо хэша — отказ', () => {
    for (const params of [{}, { hash: 'abc' }, { hash: 123 }, { document: { hash: HASH } }]) {
      expect(parseBridgeRequest(msg({ method: 'sign', params }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  // 03.12.2026 (487-43): встречная подпись — документ с подписями прежних подписантов.
  it('happy: sign со встречной подписью — хэш и документ с подписями переданы ядру на сверку', () => {
    const countersign = { doc_hash: HASH, signatures: [{ id: 1, signer: 'ivanov' }] };
    expect(parseBridgeRequest(msg({ method: 'sign', params: { hash: HASH, countersign } }))).toEqual({
      id: 1,
      method: 'sign',
      params: { hash: HASH.toUpperCase(), countersign },
    });
  });

  it('break: sign со встречной подписью без подписей, списком или сверх предела объёма — отказ', () => {
    for (const countersign of [{ signatures: [] }, [{ signatures: [1] }], 'документ', { signatures: [{ meta: 'x'.repeat(70_000) }] }]) {
      expect(parseBridgeRequest(msg({ method: 'sign', params: { hash: HASH, countersign } }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: requirePassport — команда без параметров, лишние поля отброшены', () => {
    expect(parseBridgeRequest(msg({ method: 'requirePassport', params: { passport: { series: '0000' } } }))).toEqual({
      id: 1,
      method: 'requirePassport',
      params: {},
    });
  });

  it('happy: managePaymentMethods — команда без параметров, лишние поля отброшены', () => {
    expect(parseBridgeRequest(msg({ method: 'managePaymentMethods', params: { username: 'chairman' } }))).toEqual({
      id: 1,
      method: 'managePaymentMethods',
      params: {},
    });
  });

  it('break: graphql без запроса, с запросом длиннее предела и с переменными-строкой — отказ', () => {
    for (const params of [{}, { query: '' }, { query: 'x'.repeat(20_001) }, { query: '{ a }', variables: 'x' }]) {
      expect(parseBridgeRequest(msg({ method: 'graphql', params }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('side: чужое сообщение (без признака моста, без идентификатора, не объект) — не мост, ответа нет', () => {
    for (const data of [null, 'text', 42, {}, { coopBridge: 2, id: 1, method: 'init' }, { coopBridge: BRIDGE_MARK, method: 'init' }]) {
      expect(parseBridgeRequest(data)).toEqual({ refusal: 'notBridge' });
    }
  });
});

// 30.11.2026 (487-39): страницы приложения, переходы и действия в шапке стола.
describe('мост стола: переходы и действия в шапке', () => {
  it('happy: navigate — имя страницы и параметры адреса, лишние поля отброшены', () => {
    expect(parseBridgeRequest(msg({ method: 'navigate', params: { page: 'template', params: { id: 'abc-1' }, url: 'https://x' } }))).toEqual({
      id: 1,
      method: 'navigate',
      params: { page: 'template', params: { id: 'abc-1' } },
    });
    expect(parseBridgeRequest(msg({ method: 'navigate', params: { page: 'journal' } }))).toMatchObject({ params: { page: 'journal', params: {} } });
  });

  it('happy: navigate со строкой запроса — вкладка и отбор страницы в адресе стола', () => {
    expect(parseBridgeRequest(msg({ method: 'navigate', params: { page: 'my-orders', params: {}, query: { tab: 'archive', from: 'catalog' } } }))).toEqual({
      id: 1,
      method: 'navigate',
      params: { page: 'my-orders', params: {}, query: { tab: 'archive', from: 'catalog' } },
    });
  });

  it('break: строка запроса не объектом, с числом, длиннее 512 знаков или больше 8 ключей — отказ', () => {
    const many = Object.fromEntries(Array.from({ length: 9 }, (_v, i) => [`k${i}`, 'v']));
    for (const query of ['tab=1', { tab: 1 }, { tab: 'x'.repeat(513) }, many, { 'bad key': 'v' }]) {
      expect(parseBridgeRequest(msg({ method: 'navigate', params: { page: 'my-orders', query } }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: цель navigate — страница пакета по имени либо страница стола ядра из перечня (реквизиты)', () => {
    const pages = [{ name: 'payments' }, { name: 'my-offers' }];
    expect(navigateTarget(pages, 'my-offers')).toEqual({ page: { name: 'my-offers' } });
    expect(navigateTarget(pages, 'payment-methods')).toEqual({ desktop: 'payment-methods' });
    expect(navigateTarget(pages, 'wallet')).toEqual({ desktop: 'wallet' });
  });

  it('break: цель navigate — страница стола ядра вне перечня или чужое имя — страницы нет', () => {
    for (const name of ['user-settings', 'extensions', 'chairman-settings', '']) {
      expect(navigateTarget([{ name: 'payments' }], name)).toBeNull();
    }
  });

  it('break: navigate с путём вместо имени, параметром с разделителем пути или не строкой — отказ', () => {
    for (const params of [
      { page: '../admin' },
      { page: 'template', params: { id: '../../wallet' } },
      { page: 'template', params: { id: 5 } },
      { page: 'template', params: ['x'] },
      { page: 'template', params: { a: 'x', b: 'x', c: 'x', d: 'x', e: 'x' } },
    ]) {
      expect(parseBridgeRequest(msg({ method: 'navigate', params }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: setActions — до четырёх кнопок, вид из обёрток канона, неизвестный вид и значок заменены', () => {
    expect(
      parseBridgeRequest(msg({ method: 'setActions', params: { actions: [{ id: 'create', label: ' Создать ', icon: 'add', variant: 'primary', onclick: 'x' }, { id: 'more', label: 'Ещё', icon: '<img>', variant: 'red' }] } })),
    ).toEqual({
      id: 1,
      method: 'setActions',
      params: {
        actions: [
          { id: 'create', label: 'Создать', icon: 'add', variant: BridgeActionVariant.PRIMARY, disabled: false, loading: false, badge: null, menu: null },
          { id: 'more', label: 'Ещё', icon: null, variant: BridgeActionVariant.SECONDARY, disabled: false, loading: false, badge: null, menu: null },
        ],
        title: null,
      },
    });
    expect(parseBridgeRequest(msg({ method: 'setActions', params: { actions: [] } }))).toMatchObject({ params: { actions: [] } });
  });

  it('break: setActions — пять кнопок, пустая подпись, повтор имени, не список — отказ', () => {
    const button = (id: string) => ({ id, label: id });
    for (const params of [
      { actions: ['a', 'b', 'c', 'd', 'e'].map(button) },
      { actions: [{ id: 'a', label: '  ' }] },
      { actions: [button('a'), button('a')] },
      { actions: 'create' },
      { actions: [{ id: 'a', label: 'x'.repeat(41) }] },
    ]) {
      expect(parseBridgeRequest(msg({ method: 'setActions', params }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: setActions — кнопка с меню, счётчиком и загрузкой: фильтр по состоянию в шапке стола (487-46)', () => {
    const filter = {
      id: 'mp-orders-filter',
      label: 'Состояние',
      icon: 'filter_list',
      variant: 'secondary',
      badge: 2,
      loading: true,
      menu: [
        { id: 'all', label: 'Показать все', icon: 'filter_alt_off', separator: true },
        { id: 'NEW', label: ' Новые ', checked: true, onclick: 'x' },
        { id: 'in_work', label: 'В работе', checked: false },
      ],
    };
    expect(parseBridgeRequest(msg({ method: 'setActions', params: { actions: [filter] } }))).toEqual({
      id: 1,
      method: 'setActions',
      params: {
        actions: [
          {
            id: 'mp-orders-filter',
            label: 'Состояние',
            icon: 'filter_list',
            variant: BridgeActionVariant.SECONDARY,
            disabled: false,
            loading: true,
            badge: 2,
            menu: [
              { id: 'all', label: 'Показать все', icon: 'filter_alt_off', checked: null, separator: true },
              { id: 'NEW', label: 'Новые', icon: null, checked: true, separator: false },
              { id: 'in_work', label: 'В работе', icon: null, checked: false, separator: false },
            ],
          },
        ],
        title: null,
      },
    });
  });

  it('side: setActions — счётчик ноль, дробный или больше 999 — кнопка без счётчика', () => {
    for (const badge of [0, 1.5, 1000, '3', -1]) {
      expect(parseBridgeRequest(msg({ method: 'setActions', params: { actions: [{ id: 'a', label: 'Фильтр', badge }] } }))).toMatchObject({
        params: { actions: [{ badge: null }] },
      });
    }
  });

  it('break: setActions — меню пустое, не список, больше 20 пунктов, пункт без подписи, повтор имени, имя с пробелом — отказ', () => {
    const item = (id: string) => ({ id, label: id });
    for (const menu of [
      [],
      'all',
      Array.from({ length: 21 }, (_, i) => item(`s${i}`)),
      [{ id: 'a', label: '  ' }],
      [item('a'), item('a')],
      [{ id: 'a b', label: 'x' }],
      [{ id: 'a', label: 'две\nстроки' }],
    ]) {
      expect(parseBridgeRequest(msg({ method: 'setActions', params: { actions: [{ id: 'f', label: 'Фильтр', menu }] } }))).toEqual({
        refusal: 'badRequest',
        id: 1,
      });
    }
  });

  it('happy: setActions с заголовком страницы — имя объекта одной строкой, пробелы по краям сняты (487-43)', () => {
    expect(parseBridgeRequest(msg({ method: 'setActions', params: { actions: [], title: '  Собрание участка «Ромашка» ' } }))).toEqual({
      id: 1,
      method: 'setActions',
      params: { actions: [], title: 'Собрание участка «Ромашка»' },
    });
    expect(parseBridgeRequest(msg({ method: 'setActions', params: { actions: [], title: null } }))).toMatchObject({ params: { title: null } });
  });

  it('break: setActions с заголовком — пустой, длиннее 80 знаков, с переводом строки, не строка — отказ', () => {
    for (const title of ['   ', 'я'.repeat(81), 'Собрание\nвторая строка', 42, { text: 'x' }]) {
      expect(parseBridgeRequest(msg({ method: 'setActions', params: { actions: [], title } }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: watch — таблицы приложения без повторов; пустой список снимает подписку', () => {
    expect(parseBridgeRequest(msg({ method: 'watch', params: { tables: ['greetings_templates', 'greetings_sends', 'greetings_templates'] } }))).toEqual({
      id: 1,
      method: 'watch',
      params: { tables: ['greetings_templates', 'greetings_sends'] },
    });
    expect(parseBridgeRequest(msg({ method: 'watch', params: { tables: [] } }))).toMatchObject({ params: { tables: [] } });
  });

  it('break: watch с таблицей ядра под чужим кодом, с пробелом в имени, больше 40 таблиц — отказ', () => {
    for (const tables of [['soviet::decisions'], ['users; drop'], Array.from({ length: 41 }, (_v, i) => `t${i}`), 'greetings_templates']) {
      expect(parseBridgeRequest(msg({ method: 'watch', params: { tables } }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: событие стола рамке — признак моста, имя события и данные, без идентификатора запроса', () => {
    expect(bridgeEvent(BridgeEvent.ACTION, { id: 'create' })).toEqual({ coopBridge: BRIDGE_MARK, event: 'action', data: { id: 'create' } });
    // Сообщение события мостом стола не исполняется: это ответ, а не команда.
    expect(parseBridgeRequest(bridgeEvent(BridgeEvent.ROUTE, {}))).toEqual({ refusal: 'notBridge' });
  });

  it('happy: нажатие пункта меню кнопки шапки — рамка получает имя кнопки и пункта; простая кнопка — только имя (487-46)', () => {
    expect(actionPressEvent('mp-orders-filter', 'NEW')).toEqual({ coopBridge: BRIDGE_MARK, event: 'action', data: { id: 'mp-orders-filter', item: 'NEW' } });
    expect(actionPressEvent('create')).toEqual({ coopBridge: BRIDGE_MARK, event: 'action', data: { id: 'create' } });
  });
});

describe('мост стола: клиент службы, внешняя ссылка, буфер обмена (487-42)', () => {
  it('happy: embed — служба и маршрут внутри клиента; адреса рамка не называет', () => {
    expect(parseBridgeRequest(msg({ method: 'embed', params: { service: 'matrix', hash: '/room/!abc:matrix.coop', url: 'https://evil.example' } }))).toEqual({
      id: 1,
      method: 'embed',
      params: { service: 'matrix', hash: '/room/!abc:matrix.coop' },
    });
    expect(parseBridgeRequest(msg({ method: 'embed', params: { service: 'matrix' } }))).toMatchObject({ params: { service: 'matrix', hash: null } });
    expect(parseBridgeRequest(msg({ method: 'embed', params: { service: null } }))).toMatchObject({ params: { service: null, hash: null } });
  });

  it('break: embed с адресом вместо службы, маршрутом без «/» или с кавычкой и пробелом — отказ', () => {
    for (const params of [
      { service: 'https://evil.example' },
      { service: 'matrix', hash: 'room/x' },
      { service: 'matrix', hash: '/room/"><script>' },
      { service: 'matrix', hash: '/room/a b' },
      {},
    ]) {
      expect(parseBridgeRequest(msg({ method: 'embed', params }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: адрес клиента с маршрутом — прежняя часть после # заменяется', () => {
    expect(embedSource('https://chat.coop/#/home', '/room/!a:coop')).toBe('https://chat.coop/#/room/!a:coop');
    expect(embedSource('https://chat.coop/', null)).toBe('https://chat.coop/');
  });

  it('happy: openExternal — ссылка https', () => {
    expect(parseBridgeRequest(msg({ method: 'openExternal', params: { url: 'https://apps.apple.com/app/element/id1083446067' } }))).toEqual({
      id: 1,
      method: 'openExternal',
      params: { url: 'https://apps.apple.com/app/element/id1083446067' },
    });
  });

  it('break: openExternal — http, javascript:, учётные данные в адресе, не адрес — отказ', () => {
    for (const url of ['http://example.coop', 'javascript:alert(1)', 'https://user:pass@example.coop', 'не адрес', 42]) {
      expect(parseBridgeRequest(msg({ method: 'openExternal', params: { url } }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy и break: copy — непустой текст в пределе длины', () => {
    expect(parseBridgeRequest(msg({ method: 'copy', params: { text: 'https://coop/feed.ics' } }))).toMatchObject({ params: { text: 'https://coop/feed.ics' } });
    for (const text of ['', 'я'.repeat(4001), 5]) {
      expect(parseBridgeRequest(msg({ method: 'copy', params: { text } }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: download — агрегат документа передан столу целиком: архив стол собирает сам (487-43)', () => {
    const document = {
      hash: HASH,
      rawDocument: { binary: 'JVBERi0xLjQK', full_title: 'Протокол собрания', meta: '{}' },
      document: { hash: HASH, doc_hash: HASH, meta_hash: HASH, meta: {}, signatures: [{ public_key: 'PUB', signature: 'SIG' }] },
    };
    expect(parseBridgeRequest(msg({ method: 'download', params: { document, filename: '../../evil.exe' } }))).toEqual({
      id: 1,
      method: 'download',
      params: { document },
    });
  });

  it('break: download — нет PDF, PDF не base64, подписи не списком, документ не объект, сверх предела — отказ', () => {
    const raw = (binary: unknown) => ({ rawDocument: { binary } });
    const bad: unknown[] = [
      undefined,
      'документ',
      { rawDocument: null },
      raw(''),
      raw('<script>alert(1)</script>'),
      raw(42),
      { rawDocument: { binary: 'QUJD' }, document: { signatures: 'все' } },
      { rawDocument: { binary: 'QUJD' }, document: [] },
      raw('A'.repeat(20_000_004)),
      { rawDocument: { binary: 'QUJD', full_title: 'я'.repeat(200_001) } },
    ];
    for (const document of bad) {
      expect(parseBridgeRequest(msg({ method: 'download', params: { document } }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: notify — успех и ошибка с текстом, пробелы по краям сняты', () => {
    expect(parseBridgeRequest(msg({ method: 'notify', params: { kind: 'success', message: '  Событие сохранено ' } }))).toEqual({
      id: 1,
      method: 'notify',
      params: { kind: 'success', message: 'Событие сохранено' },
    });
    expect(parseBridgeRequest(msg({ method: 'notify', params: { kind: 'error', message: 'Комната не создана' } }))).toMatchObject({
      params: { kind: 'error', message: 'Комната не создана' },
    });
  });

  it('break: notify — чужой вид, пустой или длинный текст, не строка — отказ', () => {
    const bad: Record<string, unknown>[] = [
      { kind: 'warning', message: 'текст' },
      { kind: 'info', message: 'текст' },
      { message: 'текст' },
      { kind: 'error', message: '   ' },
      { kind: 'error', message: 'я'.repeat(301) },
      { kind: 'success', message: 42 },
      { kind: 'success' },
    ];
    for (const params of bad) {
      expect(parseBridgeRequest(msg({ method: 'notify', params }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });
});

describe('мост стола: операция с аккаунта пайщика (transact)', () => {
  const vote = { account: 'eosio', name: 'linkauth', authorization: [{ actor: 'ivanov', permission: 'active' }], data: { account: 'ivanov', code: 'soviet', type: 'votefor', requirement: 'robot' } };

  it('happy: transact — действия цепи передаются ядру без изменений', () => {
    expect(parseBridgeRequest(msg({ method: 'transact', params: { actions: [vote], extra: 1 } }))).toEqual({ id: 1, method: 'transact', params: { actions: [vote] } });
  });

  it('break: transact — нет действий, больше 20, данные не объект, нет подписей, слишком большой объём — отказ', () => {
    const bad: Record<string, unknown>[] = [
      {},
      { actions: [] },
      { actions: Array.from({ length: 21 }, () => vote) },
      { actions: [{ ...vote, data: 'строка' }] },
      { actions: [{ ...vote, data: [1] }] },
      { actions: [{ ...vote, authorization: undefined }] },
      { actions: [{ ...vote, account: 1 }] },
      { actions: [{ ...vote, data: { memo: 'я'.repeat(17000) } }] },
    ];
    for (const params of bad) {
      expect(parseBridgeRequest(msg({ method: 'transact', params }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });
});

describe('политика рамки', () => {
  it('happy: политика стоит сразу после doctype — раньше любого содержимого страницы', () => {
    const out = withFramePolicy('<!doctype html><html><head><script>x()</script></head></html>');
    expect(out.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf('<script>'));
    expect(out).toContain("default-src 'none'");
  });

  it('side: страница без doctype — политика первой строкой', () => {
    expect(withFramePolicy('<p>x</p>').startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
  });

  it('happy: токены оформления стола стоят в странице сразу после политики и сильнее значений страницы', () => {
    const out = withFramePolicy('<!doctype html><style>:root{--p-canvas:#fff}</style>', { '--p-canvas': '#0b0f12', '--p-ink': 'rgb(240, 240, 240)' });
    expect(out).toContain('<style>:root:root{--p-canvas:#0b0f12;--p-ink:rgb(240, 240, 240)}</style>');
    expect(out.indexOf(':root:root')).toBeLessThan(out.indexOf(':root{--p-canvas:#fff}'));
    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf(':root:root'));
  });

  it('break: токен с чужим именем или значением, которое закрывает таблицу стилей, в страницу не попадает', () => {
    const out = withFramePolicy('<p/>', { '--p-ink': '#000}</style><script>x()</script>', 'color': 'red', '--p-line': '' });
    expect(out).not.toContain('<script>');
    expect(out).not.toContain(':root:root');
  });

  it('break: сеть рамке закрыта — connect-src отдельно не разрешён', () => {
    expect(withFramePolicy('<p/>')).not.toContain('connect-src');
  });
});

const descriptor = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ coopenomicsFrontend: 'frame', workspace: { name: 'exampleapp', title: 'Example', icon: 'extension' }, html: '<p>x</p>', ...over });

describe('описатель фронта', () => {
  it('happy: описатель разобран — рабочий стол и страница', () => {
    const workspace = { name: 'exampleapp', title: 'Example', icon: 'extension', pages: [], access: 'members' };
    expect(parseFrameDescriptor(descriptor())).toEqual({ workspace, workspaces: [workspace], coreOperations: [], chainTables: [], branchTabs: [], overlays: [], walletCards: [], appTitle: null, html: '<p>x</p>', entry: null });
  });

  // 04.12.2026: заголовок группы столов в переключателе — название приложения, не стола.
  it('happy: название приложения из описателя — appTitle без пробелов по краям', () => {
    expect(parseFrameDescriptor(descriptor({ appTitle: '  Стол заказов ' }))?.appTitle).toBe('Стол заказов');
  });

  it('break: название приложения не строка, пустое или длиннее 80 знаков — нет названия', () => {
    for (const appTitle of [42, '   ', 'я'.repeat(81)]) expect(parseFrameDescriptor(descriptor({ appTitle }))?.appTitle).toBeNull();
  });

  it('side: прежний сценарий install.js и JSON без признака — не описатель (null)', () => {
    expect(parseFrameDescriptor("'use strict';\nmodule.exports = { install() {} };")).toBeNull();
    expect(parseFrameDescriptor('{ "workspace": {} }')).toBeNull();
    expect(parseFrameDescriptor('{ not json')).toBeNull();
  });

  it('happy: страницы приложения — пункты меню, скрытая страница с подсветкой пункта меню', () => {
    const workspace = {
      name: 'greetings',
      title: 'Рассылки',
      pages: [
        { name: 'templates', path: 'templates', title: 'Шаблоны', icon: 'description' },
        { name: 'template', path: 'templates/:id', title: 'Шаблон', hidden: true, menu: 'templates' },
      ],
    };
    expect(parseFrameDescriptor(descriptor({ workspace }))?.workspace.pages).toEqual([
      { name: 'templates', path: 'templates', title: 'Шаблоны', icon: 'description', hidden: false, menu: null, access: null, branch: null, requires: null, guest: false, gate: false, badge: null, workspace: 'greetings' },
      { name: 'template', path: 'templates/:id', title: 'Шаблон', icon: 'extension', hidden: true, menu: 'templates', access: null, branch: null, requires: null, guest: false, gate: false, badge: null, workspace: 'greetings' },
    ]);
  });

  // 09.12.2026: гостевая страница — признак `guest: true`; иное значение — не гостевая.
  it('happy: гостевая страница приложения — признак guest; не true — страница не гостевая', () => {
    const workspace = {
      name: 'market',
      title: 'Стол заказчика',
      pages: [
        { name: 'catalog', path: 'catalog', title: 'Каталог', guest: true },
        { name: 'cart', path: 'cart', title: 'Корзина', guest: 'yes' },
      ],
    };
    expect(parseFrameDescriptor(descriptor({ workspace }))?.workspace.pages.map((page) => page.guest)).toEqual([true, false]);
  });

  // 10.12.2026: страница-шлюз — признак `gate: true`; иное значение — не шлюз.
  it('happy: страница-шлюз приложения — признак gate; не true — не шлюз', () => {
    const workspace = {
      name: 'market',
      title: 'Стол заказчика',
      pages: [
        { name: 'onboarding', path: 'onboarding', title: 'Подключение', gate: true },
        { name: 'catalog', path: 'catalog', title: 'Каталог', gate: 'yes' },
      ],
    };
    expect(parseFrameDescriptor(descriptor({ workspace }))?.workspace.pages.map((page) => page.gate)).toEqual([true, false]);
  });

  it('happy: страница совета внутри приложения для пайщиков — свой уровень доступа', () => {
    const workspace = {
      name: 'chatcoop',
      title: 'Мессенджер',
      pages: [
        { name: 'chat', path: 'chat', title: 'Клиент' },
        { name: 'rooms', path: 'rooms', title: 'Комнаты', access: 'council' },
      ],
    };
    expect(parseFrameDescriptor(descriptor({ workspace }))?.workspace.pages.map((page) => page.access)).toEqual([null, 'council']);
  });

  // 03.12.2026 (487-43, вариант А): страница участка — стол рисует над рамкой строку роли и вкладки.
  it('happy: страница участка — участок из адреса либо свой', () => {
    const workspace = {
      name: 'trustee',
      title: 'Кооперативный участок',
      pages: [
        { name: 'my-branch', path: 'my-branch', title: 'Мой участок', branch: 'own' },
        { name: 'branch', path: 'branches/:braname', title: 'Участок', hidden: true, menu: 'branches', branch: 'route' },
        { name: 'branches', path: 'branches', title: 'Участки' },
      ],
    };
    expect(parseFrameDescriptor(descriptor({ workspace }))?.workspace.pages.map((page) => page.branch)).toEqual(['own', 'route', null]);
  });

  it.each([
    ['пометка вне перечня', { name: 'a', path: 'a', title: 'A', branch: 'any' }],
    ['участок из адреса без параметра :braname', { name: 'a', path: 'branches/:id', title: 'A', branch: 'route' }],
  ])('break: %s — описатель отклонён', (_title, page) => {
    expect(() => parseFrameDescriptor(descriptor({ workspace: { name: 'trustee', title: 'КУ', pages: [page] } }))).toThrow(/описатель фронта/);
  });

  it('negative: неизвестный уровень доступа страницы — фронт не подключается', () => {
    const workspace = { name: 'chatcoop', title: 'Мессенджер', pages: [{ name: 'rooms', path: 'rooms', title: 'Комнаты', access: 'root' }] };
    expect(() => parseFrameDescriptor(descriptor({ workspace }))).toThrow();
  });

  it.each([
    ['путь страницы с выходом наверх', [{ name: 'a', path: '../admin', title: 'A' }]],
    ['путь страницы с абсолютным адресом', [{ name: 'a', path: '/wallet', title: 'A' }]],
    ['имена страниц повторяются', [{ name: 'a', path: 'a', title: 'A' }, { name: 'a', path: 'b', title: 'B' }]],
    ['все страницы скрыты', [{ name: 'a', path: 'a', title: 'A', hidden: true }]],
    ['пустой список страниц', []],
    // Предел 120 страниц стола (487-45: «Благорост» — 88 маршрутов).
    ['сто двадцать одна страница', Array.from({ length: 121 }, (_v, i) => ({ name: `p${i}`, path: `p${i}`, title: 'P' }))],
  ])('break: %s — описатель отклонён', (_title, pages) => {
    expect(() => parseFrameDescriptor(descriptor({ workspace: { name: 'greetings', title: 'Рассылки', pages } }))).toThrow(/описатель фронта/);
  });

  // 03.12.2026 (487-46): «Стол заказов» в рамке — четыре стола и права страниц из таблицы прав приложения.
  const market = (name: string, pages: Array<Record<string, unknown>>) => ({ name, title: name, pages });

  it('happy: несколько столов — каждый со своими страницами, первый стол — название приложения', () => {
    const parsed = parseFrameDescriptor(descriptor({
      workspace: undefined,
      workspaces: [
        market('market', [{ name: 'showcase', path: 'showcase', title: 'Витрина', requires: 'Order:create' }]),
        market('market-admin', [{ name: 'moderation', path: 'moderation', title: 'Модерация', requires: 'Review:moderate' }]),
      ],
    }));
    expect(parsed?.workspace.name).toBe('market');
    expect(parsed?.workspaces.map((ws) => ws.name)).toEqual(['market', 'market-admin']);
    expect(parsed?.workspaces.flatMap((ws) => ws.pages.map((page) => [page.workspace, page.requires]))).toEqual([
      ['market', 'Order:create'],
      ['market-admin', 'Review:moderate'],
    ]);
  });

  it('happy: страница с охватом права — `Warehouse:read:own-KU`', () => {
    const workspace = market('market-pvz', [{ name: 'warehouse', path: 'warehouse', title: 'Склад', requires: 'Warehouse:read:own-KU' }]);
    expect(parseFrameDescriptor(descriptor({ workspace }))?.workspace.pages[0].requires).toBe('Warehouse:read:own-KU');
  });

  it.each([
    ['пустой список столов', { workspaces: [] }],
    ['семь столов', { workspaces: Array.from({ length: 7 }, (_v, i) => market(`ws${i}`, [{ name: `p${i}`, path: 'p', title: 'P' }])) }],
    ['имена столов повторяются', { workspaces: [market('market', [{ name: 'a', path: 'a', title: 'A' }]), market('market', [{ name: 'b', path: 'b', title: 'B' }])] }],
    ['имена страниц разных столов повторяются', { workspaces: [market('market', [{ name: 'a', path: 'a', title: 'A' }]), market('market-pvz', [{ name: 'a', path: 'a', title: 'A' }])] }],
    ['список столов не массив', { workspaces: { market: {} } }],
  ])('break: %s — описатель отклонён', (_title, over) => {
    expect(() => parseFrameDescriptor(descriptor(over))).toThrow(/описатель фронта/);
  });

  it.each([
    ['строчная буква ресурса', 'order:create'],
    ['без действия', 'Order'],
    ['пробел внутри', 'Order: create'],
    ['не строка', 1],
  ])('break: право страницы вне формата (%s) — описатель отклонён', (_title, requires) => {
    const workspace = market('market', [{ name: 'a', path: 'a', title: 'A', requires }]);
    expect(() => parseFrameDescriptor(descriptor({ workspace }))).toThrow(/право страницы a/);
  });

  // 30.11.2026 (487-39): фронт — сборка по адресу версии.
  it('happy: описатель сборки — входной файл, страницы строкой нет', () => {
    const parsed = parseFrameDescriptor(descriptor({ html: undefined, root: 'frontend/dist', entry: 'index.html', files: { 'index.html': 'a'.repeat(64) } }));
    expect(parsed?.entry).toBe('index.html');
    expect(parsed?.html).toBeNull();
  });

  // 04.12.2026: описатель режима разработки — входной файл без перечня файлов.
  it('happy: [apps.dev-mode.desktop.descriptor.happy] описатель режима разработки без перечня файлов — сборка по входному файлу', () => {
    const parsed = parseFrameDescriptor(descriptor({ html: undefined, entry: 'index.html' }));
    expect(parsed?.entry).toBe('index.html');
    expect(parsed?.html).toBeNull();
  });

  it('break: [apps.dev-mode.desktop.descriptor.break] входной файл вне формата без перечня файлов — описатель отклонён', () => {
    expect(() => parseFrameDescriptor(descriptor({ html: undefined, entry: '../../install.js' }))).toThrow(/описатель фронта/);
  });

  it.each([
    ['входной файл с выходом наверх', '../../install.js'],
    ['входной файл — абсолютный адрес', 'https://evil.example/x.html'],
    ['входного файла нет', undefined],
  ])('break: %s — описатель сборки отклонён', (_title, entry) => {
    expect(() => parseFrameDescriptor(descriptor({ html: undefined, root: 'frontend/dist', entry, files: { 'index.html': 'a'.repeat(64) } }))).toThrow(/описатель фронта/);
  });

  it('happy: уровень доступа стола — из описателя; не задан — все принятые пайщики', () => {
    expect(parseFrameDescriptor(descriptor({ workspace: { name: 'greetings', title: 'Рассылки', access: 'chairman' } }))?.workspace.access).toBe('chairman');
    expect(parseFrameDescriptor(descriptor())?.workspace.access).toBe('members');
  });

  it('break: уровень доступа вне перечня — описатель отклонён', () => {
    expect(() => parseFrameDescriptor(descriptor({ workspace: { name: 'greetings', title: 'Рассылки', access: 'admin' } }))).toThrow(/описатель фронта/);
  });

  it('side: значок вне формата заменяется значком по умолчанию', () => {
    expect(parseFrameDescriptor(descriptor({ workspace: { name: 'exampleapp', title: 'Example', icon: '<img onerror=x>' } }))?.workspace.icon).toBe('extension');
  });

  it.each([
    ['имя стола с путём', { workspace: { name: '../admin', title: 'X' } }],
    ['имя стола пустое', { workspace: { name: '', title: 'X' } }],
    ['заголовок пуст', { workspace: { name: 'exampleapp', title: '' } }],
    ['заголовок длиннее предела', { workspace: { name: 'exampleapp', title: 'x'.repeat(61) } }],
    ['страница пуста', { html: '' }],
    ['страница не строка', { html: { a: 1 } }],
  ])('break: %s — описатель отклонён, как сценарий он не выполняется', (_title, over) => {
    expect(() => parseFrameDescriptor(descriptor(over))).toThrow(/описатель фронта/);
  });
});

// 03.12.2026 (487-46): «Стол заказов» в рамке встраивал части ядра (кошелёк, проверка личности,
// доверенные лица). Запрос к ядру стол выполняет токеном пайщика — только операции из перечня пакета.
describe('операции ядра из рамки (core)', () => {
  const ALLOWED = ['getUserWallets', 'addTrustedAccount'];

  it('happy: команда core принимается с теми же проверками, что graphql', () => {
    expect(parseBridgeRequest(msg({ method: 'core', params: { query: '{ getUserWallets { x } }', variables: { a: 1 } } }))).toEqual({
      id: 1,
      method: 'core',
      params: { query: '{ getUserWallets { x } }', variables: { a: 1 } },
    });
    expect(parseBridgeRequest(msg({ method: 'core', params: { query: '' } }))).toEqual({ refusal: 'badRequest', id: 1 });
  });

  it('happy: корневые поля запроса и мутации Zeus — с переменными, псевдонимом, аргументами и строками', () => {
    const query = 'query ($data: GetWalletsInput!) {wallets: getUserWallets(data: $data, note: "a } b"){ id balance }}';
    expect(coreOperationFields(query)).toEqual(['getUserWallets']);
    expect(coreOperationFields('mutation Add($d: AddTrustedAccountInput!) @x { addTrustedAccount(data: $d) { braname } }')).toEqual(['addTrustedAccount']);
    expect(isAllowedCoreRequest(query, ALLOWED)).toBe(true);
  });

  it.each([
    ['поле вне перечня рядом с разрешённым', '{ getUserWallets { id } deleteAccount(data: {}) }'],
    ['поле вне перечня под псевдонимом разрешённого', '{ getUserWallets: deleteAccount { ok } }'],
    ['подписка', 'subscription { getUserWallets { id } }'],
    ['две операции', 'query A { getUserWallets { id } } mutation B { deleteAccount }'],
    ['фрагмент на верхнем уровне', '{ ...F } fragment F on Query { deleteAccount }'],
    ['вложенный фрагмент на верхнем уровне', '{ ... on Query { deleteAccount } }'],
    ['определение фрагмента после операции', '{ getUserWallets { ...F } } fragment F on Wallet { id }'],
    ['служебное поле', '{ __typename }'],
    ['незакрытая строка', '{ getUserWallets(note: "a) { id } }'],
    ['несбалансированные скобки', '{ getUserWallets { id }'],
    ['пустой запрос', ''],
  ])('break: %s — стол запрос не выполняет', (_title, query) => {
    expect(isAllowedCoreRequest(query, ALLOWED)).toBe(false);
  });

  it('happy: grants без параметров — стол перечитывает права пакета; лишние параметры отбрасываются', () => {
    expect(parseBridgeRequest(msg({ method: 'grants', params: {} }))).toEqual({ id: 1, method: 'grants', params: {} });
    expect(parseBridgeRequest(msg({ method: 'grants', params: { username: 'chairman' } }))).toEqual({ id: 1, method: 'grants', params: {} });
  });

  it('happy: watch с таблицами цепи отдельным списком chain — контракт::таблица, без повторов', () => {
    expect(parseBridgeRequest(msg({ method: 'watch', params: { tables: ['orders'], chain: ['marketplace::config', 'branch::branches', 'branch::branches'] } }))).toEqual({
      id: 1,
      method: 'watch',
      params: { tables: ['orders'], chain: ['marketplace::config', 'branch::branches'] },
    });
  });

  it('happy: watch с таблицей базы ядра core::таблица в списке chain', () => {
    expect(parseBridgeRequest(msg({ method: 'watch', params: { tables: [], chain: ['core::payments', 'core::powers_of_attorney'] } }))).toEqual({
      id: 1,
      method: 'watch',
      params: { tables: [], chain: ['core::payments', 'core::powers_of_attorney'] },
    });
    expect(liveTableRef('core::payments', '@voskhod/marketplace')).toEqual({ code: 'core', table: 'payments' });
  });

  it('happy: таблица базы расширения ядра под его кодом — «Стол заказов» слушает расходы участка (expenses::expense_proposals)', () => {
    const chain = ['expenses::expense_proposals', 'expenses::expense_files', 'soviet::powers_of_attorney'];
    expect(parseBridgeRequest(msg({ method: 'watch', params: { tables: [], chain } }))).toEqual({ id: 1, method: 'watch', params: { tables: [], chain } });
    expect(liveTableRef('expenses::expense_proposals', '@voskhod/marketplace')).toEqual({ code: 'expenses', table: 'expense_proposals' });
    expect(parseFrameDescriptor(descriptor({ chainTables: ['expenses::expense_plans', 'marketplace::config'] }))?.chainTables).toEqual(['expenses::expense_plans', 'marketplace::config']);
  });

  it('break: chain с таблицей без кода, с заглавной буквой, с пустой частью, с кодом не с буквы, не списком либо больше 40 — отказ', () => {
    for (const chain of [['config'], ['Market::config'], ['expenses::Expense_plans'], ['expenses::'], ['::expense_plans'], ['1exp::expense_plans'], ['core::Payments'], 'marketplace::config', Array.from({ length: 41 }, (_v, i) => `market::t${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`)]) {
      expect(parseBridgeRequest(msg({ method: 'watch', params: { tables: [], chain } }))).toEqual({ refusal: 'badRequest', id: 1 });
    }
  });

  it('happy: перечень таблиц цепи в описателе; не задан — пусто', () => {
    expect(parseFrameDescriptor(descriptor({ chainTables: ['marketplace::config', 'branch::aids', 'core::payments'] }))?.chainTables).toEqual(['marketplace::config', 'branch::aids', 'core::payments']);
    expect(parseFrameDescriptor(descriptor())?.chainTables).toEqual([]);
  });

  it('break: перечень таблиц цепи вне формата — описатель отклонён', () => {
    expect(() => parseFrameDescriptor(descriptor({ chainTables: ['config'] }))).toThrow(/chainTables/);
    expect(() => parseFrameDescriptor(descriptor({ chainTables: 'marketplace::config' }))).toThrow(/chainTables/);
    expect(() => parseFrameDescriptor(descriptor({ chainTables: ['expenses::Expense_plans'] }))).toThrow(/chainTables/);
  });

  it('happy: последний параметр пути страницы бывает необязательным; в середине пути — нет', () => {
    const page = (path: string) => ({ name: 'warehouse', path, title: 'Склад' });
    expect(parseFrameDescriptor(descriptor({ workspace: { name: 'market-pvz', title: 'ПВЗ', pages: [page('warehouse/:section?')] } }))?.workspace.pages[0].path).toBe('warehouse/:section?');
    expect(() => parseFrameDescriptor(descriptor({ workspace: { name: 'market-pvz', title: 'ПВЗ', pages: [page('warehouse/:section?/cells')] } }))).toThrow(/описатель фронта/);
  });

  it('break: перечень пакета пуст — ни одна операция ядра не выполняется', () => {
    expect(isAllowedCoreRequest('{ getUserWallets { id } }', [])).toBe(false);
  });

  it('happy: перечень операций ядра в описателе — без повторов; не задан — пусто', () => {
    expect(parseFrameDescriptor(descriptor({ coreOperations: ['getUserWallets', 'getUserWallets', 'addTrustedAccount'] }))?.coreOperations).toEqual([
      'getUserWallets',
      'addTrustedAccount',
    ]);
    expect(parseFrameDescriptor(descriptor())?.coreOperations).toEqual([]);
  });

  it.each([
    ['не список', { coreOperations: 'getUserWallets' }],
    ['имя с точкой', { coreOperations: ['Wallet.get'] }],
    ['имя не строка', { coreOperations: [1] }],
    ['двести одна операция', { coreOperations: Array.from({ length: 201 }, (_v, i) => `op${i}`) }],
  ])('break: перечень операций ядра %s — описатель отклонён', (_title, over) => {
    expect(() => parseFrameDescriptor(descriptor(over))).toThrow(/coreOperations/);
  });
});

// 04.12.2026 (487-46): места приложения на экранах стола ядра — число у пункта
// меню, вкладка страницы участка, окно поверх стола. Объявляет их описатель,
// отвечает бэкенд приложения, показывает стол. Ошибка здесь — вкладка без
// участка, окно со страницей, которой нет, либо сигнал чужой таблицы ядра.
describe('места приложения на экранах стола (487-46)', () => {
  const pvz = {
    name: 'market-pvz',
    title: 'ПВЗ',
    pages: [
      { name: 'initiators', path: 'initiators', title: 'Инициаторы участка', badge: { query: 'marketplacePvzInitiatorsCount', tables: ['marketplace::invprops'] } },
      { name: 'branch-summary', path: 'branch-summary/:braname', title: 'Участок', hidden: true },
      { name: 'onsite-gate', path: 'onsite-gate', title: 'Подпись на месте', hidden: true },
    ],
  };
  const tab = { id: 'summary', title: 'Стол заказов', icon: 'storefront', page: 'branch-summary', involved: { query: 'marketplaceBranchInvolved', tables: ['marketplace_ku_details', 'branch::branches'] } };
  const overlay = { id: 'onsite', page: 'onsite-gate', check: { query: 'marketplaceOnsiteGatePending', tables: ['marketplace_order', 'marketplace_order'] } };
  const full = (over: Record<string, unknown> = {}) =>
    descriptor({ workspace: pvz, chainTables: ['marketplace::invprops', 'branch::branches'], branchTabs: [tab], overlays: [overlay], ...over });

  it('happy: число у пункта меню, вкладка участка и окно разобраны; повтор таблицы ленты снят', () => {
    const parsed = parseFrameDescriptor(full());
    expect(parsed?.workspace.pages[0].badge).toEqual({ query: 'marketplacePvzInitiatorsCount', tables: ['marketplace::invprops'] });
    expect(parsed?.workspace.pages[1].badge).toBeNull();
    expect(parsed?.branchTabs).toEqual([{ ...tab, involved: { query: 'marketplaceBranchInvolved', tables: ['marketplace_ku_details', 'branch::branches'] } }]);
    expect(parsed?.overlays).toEqual([{ id: 'onsite', page: 'onsite-gate', check: { query: 'marketplaceOnsiteGatePending', tables: ['marketplace_order'] } }]);
  });

  it('side: мест не объявлено — пусто; запрос без таблиц ленты — только при входе', () => {
    const parsed = parseFrameDescriptor(full({ branchTabs: undefined, overlays: [{ id: 'onsite', page: 'onsite-gate', check: { query: 'marketplaceOnsiteGatePending' } }] }));
    expect(parsed?.branchTabs).toEqual([]);
    expect(parsed?.overlays[0].check.tables).toEqual([]);
  });

  it('break: вкладка участка на странице без параметра :braname — описатель отклонён', () => {
    expect(() => parseFrameDescriptor(full({ branchTabs: [{ ...tab, page: 'initiators' }] }))).toThrow(/без параметра :braname/);
  });

  it('break: вкладка и окно со страницей, которой нет у приложения, — описатель отклонён', () => {
    expect(() => parseFrameDescriptor(full({ branchTabs: [{ ...tab, page: 'nowhere' }] }))).toThrow(/страница nowhere не объявлена/);
    expect(() => parseFrameDescriptor(full({ overlays: [{ ...overlay, page: 'nowhere' }] }))).toThrow(/страница nowhere не объявлена/);
  });

  it('break: таблица ядра вне перечня chainTables — стол не сигналит приложению чужие таблицы', () => {
    expect(() => parseFrameDescriptor(full({ chainTables: ['marketplace::invprops'] }))).toThrow(/вне перечня chainTables: branch::branches/);
  });

  it.each([
    ['запрос с фигурной скобкой', { ...overlay, check: { query: 'a { b }' } }],
    ['запрос пуст', { ...overlay, check: {} }],
    ['таблица ленты вне формата', { ...overlay, check: { query: 'x', tables: ['Market'] } }],
    ['таблиц ленты больше предела', { ...overlay, check: { query: 'x', tables: Array.from({ length: 13 }, (_v, i) => `t${String.fromCharCode(97 + i)}`) } }],
  ])('break: %s — описатель отклонён', (_title, item) => {
    expect(() => parseFrameDescriptor(full({ overlays: [item] }))).toThrow(/описатель фронта/);
  });

  it('break: два окна с одним именем либо мест больше предела — описатель отклонён', () => {
    expect(() => parseFrameDescriptor(full({ overlays: [overlay, overlay] }))).toThrow(/имена повторяются/);
    const many = Array.from({ length: 5 }, (_v, i) => ({ ...overlay, id: `o${i}` }));
    expect(() => parseFrameDescriptor(full({ overlays: many }))).toThrow(/до 4 записей/);
  });

  it('happy: рамка окна закрывает окно командой close; лишние параметры отброшены', () => {
    expect(parseBridgeRequest(msg({ method: 'close', params: { force: true } }))).toEqual({ id: 1, method: 'close', params: {} });
  });
});

// 29.11.2026, решение владельца: код издателя в окне стола не выполняется.
// Прежний сценарий install.js получал всё, что доступно столу, включая ключ
// пайщика; теперь стол подключает фронт пакета только рамкой.
describe('фронт пакета каталога — только рамка', () => {
  it('happy: описатель рамки подключается', () => {
    expect(requireFrameDescriptor(descriptor(), '@voskhod/exampleapp').workspace.name).toBe('exampleapp');
  });

  it.each([
    ['сценарий CommonJS', "'use strict';\nmodule.exports = { install: () => [] };"],
    ['сценарий с вызовом сразу', '(function(){ window.stolen = localStorage })()'],
    ['JSON без признака рамки', '{ "workspace": { "name": "x", "title": "X" }, "html": "<b>" }'],
  ])('break: %s — пакет не подключается, причина называет пакет и рамку', (_title, code) => {
    expect(() => requireFrameDescriptor(code, '@voskhod/demoapp')).toThrow(/@voskhod\/demoapp.*изолированную рамку/);
  });
});

describe('координаты пакета', () => {
  it('happy и break', () => {
    expect(packageCoords('@voskhod/exampleapp')).toEqual({ scope: 'voskhod', name: 'exampleapp' });
    expect(packageCoords('exampleapp')).toBeNull();
    expect(packageCoords('@voskhod/../x')).toBeNull();
  });
});
