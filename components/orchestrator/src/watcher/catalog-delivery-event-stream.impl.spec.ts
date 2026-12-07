/**
 * @fileoverview Поток событий каталога (487-34): watcher узнаёт о подписках и
 * выпусках опросом catalog-delivery вместо таблиц контракта apps.
 */
import { CatalogDeliveryEventStream, type LatestVersionPort } from './catalog-delivery-event-stream.impl';
import { CatalogTenantToken } from './catalog-tenant-token';
import type { AppsContractEvent } from './ports';

const PKG = '@voskhod/chatcoop';

describe('CatalogDeliveryEventStream', () => {
  let active: Array<{ package_id: string; state: string; end_at: string }>;
  let authHeaders: string[];
  let latest: string | null;

  beforeEach(() => {
    active = [{ package_id: PKG, state: 'active', end_at: '2026-11-30T00:00:00.000Z' }];
    authHeaders = [];
    latest = '1.0.0';
    global.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      authHeaders.push((init?.headers as Record<string, string>).Authorization);
      return new Response(JSON.stringify({ subscriptions: active, meta: {} }), { status: 200 });
    }) as typeof fetch;
  });

  const build = (
    releasePollEvery = 1,
    installedPackages?: () => Promise<string[]>,
    runningPackages?: () => Promise<string[]>,
    stoppedPackages?: () => Promise<string[]>,
    installedVersions?: () => Promise<Map<string, string>>,
  ) => {
    const token = new CatalogTenantToken();
    token.set('tenant-jwt');
    const versions: LatestVersionPort = { latestVersion: jest.fn(async () => latest) };
    const stream = new CatalogDeliveryEventStream(
      {
        catalogDeliveryBaseUrl: 'http://catalog-delivery:3001',
        coopname: 'voskhod',
        pollIntervalMs: 1000,
        releasePollEvery,
        installedPackages,
        runningPackages,
        stoppedPackages,
        installedVersions,
      },
      token,
      versions,
    );
    const events: AppsContractEvent[] = [];
    const handler = jest.fn(async (e: AppsContractEvent) => {
      events.push(e);
    });
    return { stream, events, handler, versions };
  };

  it('happy: первый опрос — снимок: каждая действующая подписка даёт активацию; вход по tenant JWT', async () => {
    const { stream, events, handler } = build();
    await stream.poll(handler);
    expect(events).toEqual([
      expect.objectContaining({ kind: 'subscription-activated', coopname: 'voskhod', packageId: PKG }),
    ]);
    expect(authHeaders).toEqual(['Bearer tenant-jwt']);
  });

  it('break: продление подписки (новый end_at) не переустанавливает пакет', async () => {
    const { stream, events, handler } = build();
    await stream.poll(handler);
    active[0].end_at = '2026-12-31T00:00:00.000Z';
    await stream.poll(handler);
    expect(events.filter((e) => e.kind === 'subscription-activated')).toHaveLength(1);
  });

  it('happy: подписка пропала или истекла — subscription-expired', async () => {
    const { stream, events, handler } = build();
    await stream.poll(handler);
    active[0].state = 'expired';
    await stream.poll(handler);
    expect(events[events.length - 1]).toEqual(
      expect.objectContaining({ kind: 'subscription-expired', packageId: PKG }),
    );
  });

  it('side: установка при активации упала — следующий опрос выдаёт активацию снова', async () => {
    const { stream, events } = build();
    const failing = jest.fn(async (e: AppsContractEvent) => {
      events.push(e);
      throw new Error('docker pull failed');
    });
    await stream.poll(failing);
    await stream.poll(failing);
    expect(events.filter((e) => e.kind === 'subscription-activated')).toHaveLength(2);
  });

  // Сломанный образ не должен дёргать реестр каждый опрос: первая неудача
  // повторяется следующим опросом, дальше пауза удваивается (25.11.2026).
  it('side: установка падает подряд — третья попытка ждёт паузу, после паузы идёт снова', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-25T12:00:00.000Z') });
    try {
      const { stream, events } = build();
      const failing = jest.fn(async (e: AppsContractEvent) => {
        events.push(e);
        throw new Error('docker pull failed');
      });
      const activations = () => events.filter((e) => e.kind === 'subscription-activated').length;
      await stream.poll(failing); // 1-я неудача: повтор без паузы
      await stream.poll(failing); // 2-я неудача: пауза 2 × опрос = 2 с
      expect(activations()).toBe(2);
      await stream.poll(failing); // пауза идёт — попытки нет
      expect(activations()).toBe(2);
      jest.setSystemTime(Date.now() + 2_001);
      await stream.poll(failing);
      expect(activations()).toBe(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('break: пока идёт пауза после неудачи, подписка не считается установленной и не даёт subscription-expired при отмене', async () => {
    const { stream, events } = build();
    const failing = jest.fn(async (e: AppsContractEvent) => {
      events.push(e);
      throw new Error('healthcheck timeout');
    });
    await stream.poll(failing);
    await stream.poll(failing);
    await stream.poll(failing); // пауза: подписка отложена
    active.length = 0; // подписку отменили, так и не установив
    await stream.poll(failing);
    expect(events.filter((e) => e.kind === 'subscription-expired')).toHaveLength(0);
  });

  it('happy: после удачной установки счётчик неудач сброшен — новая неудача снова повторяется сразу', async () => {
    const { stream, events } = build();
    let fail = true;
    const flaky = jest.fn(async (e: AppsContractEvent) => {
      events.push(e);
      if (fail) throw new Error('docker pull failed');
    });
    await stream.poll(flaky); // неудача
    fail = false;
    await stream.poll(flaky); // удача
    expect(events.filter((e) => e.kind === 'subscription-activated')).toHaveLength(2);
    await stream.poll(flaky); // установлено — повторной активации нет
    expect(events.filter((e) => e.kind === 'subscription-activated')).toHaveLength(2);
  });

  // Подписку отменили, пока оркестратор был выключен: после старта он не
  // знает про неё, а контейнер приложения работает дальше (25.11.2026).
  it('happy: приложение стоит на узле без действующей подписки — первый опрос даёт subscription-expired', async () => {
    active.length = 0;
    const { stream, events, handler } = build(1, async () => ['@voskhod/orphan']);
    await stream.poll(handler);
    expect(events).toEqual([
      expect.objectContaining({ kind: 'subscription-expired', packageId: '@voskhod/orphan' }),
    ]);
  });

  it('break: приложение стоит и подписка действует — первый опрос его не снимает, а активирует как обычно', async () => {
    const { stream, events, handler } = build(1, async () => [PKG]);
    await stream.poll(handler);
    expect(events.map((e) => e.kind)).toEqual(['subscription-activated']);
  });

  it('break: список установленного читается только первым опросом — позже установленное вручную не снимается', async () => {
    let installed: string[] = [];
    const { stream, events, handler } = build(1, async () => installed);
    await stream.poll(handler);
    installed = ['@voskhod/later'];
    await stream.poll(handler);
    expect(events.filter((e) => e.kind === 'subscription-expired')).toHaveLength(0);
  });

  it('happy: новая версия у действующей подписки — release-published; первое наблюдение версии события не даёт', async () => {
    const { stream, events, handler } = build();
    await stream.poll(handler); // снимок
    await stream.poll(handler); // первое наблюдение 1.0.0
    latest = '1.1.0';
    await stream.poll(handler);
    const published = events.filter((e) => e.kind === 'release-published');
    expect(published).toEqual([expect.objectContaining({ packageId: PKG, version: '1.1.0', scopeType: 'all' })]);
  });

  // 03.12.2026: выпуск вышел между стартом оркестратора и первой проверкой выпусков.
  it('break: первое наблюдение версии новее установленной — release-published', async () => {
    const installed = new Map([[PKG, '1.0.0']]);
    const { stream, events, handler } = build(1, undefined, undefined, undefined, async () => installed);
    await stream.poll(handler); // снимок: установлена 1.0.0
    latest = '1.1.0';
    await stream.poll(handler); // первое наблюдение — уже 1.1.0
    expect(events.filter((e) => e.kind === 'release-published')).toEqual([
      expect.objectContaining({ packageId: PKG, version: '1.1.0' }),
    ]);
    installed.set(PKG, '1.1.0');
    await stream.poll(handler);
    expect(events.filter((e) => e.kind === 'release-published')).toHaveLength(1);
  });

  it('side: первое наблюдение совпало с установленной версией — события нет', async () => {
    const { stream, events, handler } = build(1, undefined, undefined, undefined, async () => new Map([[PKG, '1.0.0']]));
    await stream.poll(handler);
    await stream.poll(handler);
    expect(events.filter((e) => e.kind === 'release-published')).toHaveLength(0);
  });

  it('break: обновление после первого наблюдения упало — следующий опрос выпусков повторяет его', async () => {
    const { stream, events, handler } = build(1, undefined, undefined, undefined, async () => new Map([[PKG, '1.0.0']]));
    await stream.poll(handler);
    latest = '1.1.0';
    await stream.poll(async (e) => {
      events.push(e);
      if (e.kind === 'release-published') throw new Error('сбой установки');
    });
    await stream.poll(handler);
    expect(events.filter((e) => e.kind === 'release-published')).toHaveLength(2);
  });

  it('side: реестр версий не ответил — первое наблюдение только запоминается, опрос не падает', async () => {
    const { stream, events, handler } = build(1, undefined, undefined, undefined, async () => {
      throw new Error('база недоступна');
    });
    await stream.poll(handler);
    latest = '1.1.0';
    await stream.poll(handler);
    expect(events.filter((e) => e.kind === 'release-published')).toHaveLength(0);
  });

  // 487-37: обновление, которое ждёт согласия председателя, повторяется.
  it('break: обработчик обновления упал — версия возвращается, следующий опрос выпусков повторяет обновление', async () => {
    const { stream, events, handler } = build();
    await stream.poll(handler); // снимок
    await stream.poll(handler); // первое наблюдение 1.0.0
    latest = '1.1.0';
    const failing = async (e: AppsContractEvent): Promise<void> => {
      events.push(e);
      if (e.kind === 'release-published') throw new Error('ждёт согласия');
    };
    await stream.poll(failing);
    await stream.poll(handler);
    const published = events.filter((e) => e.kind === 'release-published');
    expect(published).toHaveLength(2);
    expect(published[1]).toEqual(expect.objectContaining({ packageId: PKG, version: '1.1.0' }));
    // Обновление установлено — третьего события нет.
    await stream.poll(handler);
    expect(events.filter((e) => e.kind === 'release-published')).toHaveLength(2);
  });

  it('happy: сигнал повторной установки — версии сверяются ближайшим опросом, не дожидаясь планового', async () => {
    const { stream, handler, versions } = build(50);
    await stream.poll(handler); // снимок
    await stream.poll(handler);
    expect(versions.latestVersion).not.toHaveBeenCalled();
    stream.recheck(PKG);
    await stream.poll(handler);
    expect(versions.latestVersion).toHaveBeenCalledTimes(1);
    // Сигнал разовый: следующий опрос версии не сверяет.
    await stream.poll(handler);
    expect(versions.latestVersion).toHaveBeenCalledTimes(1);
  });

  it('happy: сигнал повторной установки снимает паузу после неудачной установки', async () => {
    const { stream, events, handler } = build(50);
    const failing = async (e: AppsContractEvent): Promise<void> => {
      events.push(e);
      throw new Error('ждёт согласия');
    };
    await stream.poll(failing); // неудача 1 — повтор следующим опросом
    await stream.poll(failing); // неудача 2 — пауза 2 с
    const before = events.filter((e) => e.kind === 'subscription-activated').length;
    await stream.poll(handler); // пауза идёт: события нет
    expect(events.filter((e) => e.kind === 'subscription-activated')).toHaveLength(before);
    stream.recheck(PKG);
    await stream.poll(handler);
    expect(events.filter((e) => e.kind === 'subscription-activated')).toHaveLength(before + 1);
  });

  it('happy: у пакета не осталось доступной версии — release-withdrawn', async () => {
    const { stream, events, handler } = build();
    await stream.poll(handler);
    await stream.poll(handler);
    latest = null;
    await stream.poll(handler);
    expect(events[events.length - 1]).toEqual(
      expect.objectContaining({ kind: 'release-withdrawn', packageId: PKG, version: '1.0.0' }),
    );
  });

  it('[apps.withdraw.full-removal.side.01] после отзыва снятое приложение не устанавливается заново, пока нет нового выпуска', async () => {
    let running = [PKG];
    const { stream, events, handler } = build(1, undefined, async () => running);
    await stream.poll(handler);
    await stream.poll(handler);
    latest = null;
    await stream.poll(handler);
    expect(events[events.length - 1]).toEqual(expect.objectContaining({ kind: 'release-withdrawn', packageId: PKG }));
    // Оркестратор снял контейнер: сторож контейнеров его не возвращает.
    running = [];
    const activations = () => events.filter((e) => e.kind === 'subscription-activated').length;
    const before = activations();
    await stream.poll(handler);
    await stream.poll(handler);
    expect(activations()).toBe(before);
    // Модератор одобрил новый выпуск: приложение устанавливается как новая подписка.
    latest = '1.1.0';
    await stream.poll(handler);
    await stream.poll(handler);
    expect(activations()).toBe(before + 1);
  });

  it('side: версии проверяются раз в releasePollEvery опросов', async () => {
    const { stream, handler, versions } = build(3);
    for (let i = 0; i < 4; i += 1) await stream.poll(handler);
    expect(versions.latestVersion).toHaveBeenCalledTimes(1);
  });

  it('break: каталог ответил ошибкой — событий нет, известные подписки не теряются', async () => {
    const { stream, events, handler } = build();
    await stream.poll(handler);
    global.fetch = (async () => new Response('down', { status: 503 })) as typeof fetch;
    await expect(stream.poll(handler)).rejects.toThrow(/503/);
    expect(events.filter((e) => e.kind === 'subscription-expired')).toHaveLength(0);
  });

  // До 26.11.2026 оркестратор помнил установленное только в памяти: контейнер,
  // удалённый или остановленный мимо него, не работал до перезапуска оркестратора.
  describe('сверка с работающими контейнерами', () => {
    const activations = (events: AppsContractEvent[]) =>
      events.filter((e) => e.kind === 'subscription-activated').length;

    it('happy: контейнер приложения исчез — следующий опрос ставит приложение заново', async () => {
      let running: string[] = [];
      const { stream, events, handler } = build(1000, undefined, async () => running);
      await stream.poll(handler); // установка
      running = [PKG];
      await stream.poll(handler); // контейнер замечен работающим
      expect(activations(events)).toBe(1);
      running = [];
      await stream.poll(handler);
      expect(activations(events)).toBe(2);
    });

    it('side: контейнер работает — повторной установки нет ни на одном опросе', async () => {
      const { stream, events, handler } = build(1000, undefined, async () => [PKG]);
      await stream.poll(handler);
      await stream.poll(handler);
      await stream.poll(handler);
      expect(activations(events)).toBe(1);
    });

    it('side: приложение без бэкенда (контейнера не было никогда) не переустанавливается', async () => {
      const { stream, events, handler } = build(1000, undefined, async () => []);
      await stream.poll(handler);
      await stream.poll(handler);
      await stream.poll(handler);
      expect(activations(events)).toBe(1);
    });

    it('break: повторная установка упала — действует пауза повтора, шторма установок нет', async () => {
      let running: string[] = [PKG];
      const { stream, handler } = build(1000, undefined, async () => running);
      await stream.poll(handler);
      await stream.poll(handler);
      running = [];
      handler.mockRejectedValue(new Error('docker pull: нет сети'));
      const before = handler.mock.calls.length;
      await stream.poll(handler); // 1-я попытка
      await stream.poll(handler); // 2-я — сразу
      await stream.poll(handler); // пауза
      await stream.poll(handler); // пауза
      expect(handler.mock.calls.length - before).toBe(2);
    });

    it('side: подписка закончилась — контейнер снимается обычным путём, сверка его не возвращает', async () => {
      let running: string[] = [PKG];
      const { stream, events, handler } = build(1000, undefined, async () => running);
      await stream.poll(handler);
      await stream.poll(handler);
      active = [];
      running = [];
      await stream.poll(handler);
      await stream.poll(handler);
      expect(activations(events)).toBe(1);
      expect(events.filter((e) => e.kind === 'subscription-expired')).toHaveLength(1);
    });
  });
  // «Выключить» (487-42, слово владельца 01.12.2026): контейнер остановлен
  // председателем намеренно — опрос его не поднимает и не обновляет.
  describe('выключенное приложение', () => {
    const activations = (events: AppsContractEvent[]) =>
      events.filter((e) => e.kind === 'subscription-activated').length;

    it('happy: контейнер выключенного приложения остановлен — опрос его не переустанавливает', async () => {
      let running: string[] = [];
      let stopped: string[] = [];
      const { stream, events, handler } = build(1000, undefined, async () => running, async () => stopped);
      await stream.poll(handler); // установка
      running = [PKG];
      await stream.poll(handler); // контейнер замечен работающим
      running = [];
      stopped = [PKG];
      await stream.poll(handler);
      await stream.poll(handler);
      expect(activations(events)).toBe(1);
    });

    it('side: новая версия у выключенного приложения не устанавливается до включения, после включения — устанавливается', async () => {
      let stopped: string[] = [];
      const { stream, events, handler } = build(1, undefined, undefined, async () => stopped);
      await stream.poll(handler); // снимок
      await stream.poll(handler); // первое наблюдение 1.0.0
      stopped = [PKG];
      latest = '1.1.0';
      await stream.poll(handler);
      expect(events.filter((e) => e.kind === 'release-published')).toHaveLength(0);
      stopped = [];
      stream.recheck(PKG);
      await stream.poll(handler);
      expect(events.filter((e) => e.kind === 'release-published')).toEqual([
        expect.objectContaining({ packageId: PKG, version: '1.1.0' }),
      ]);
    });

    it('side: подписка выключенного приложения истекла — снятие идёт обычным путём', async () => {
      const { stream, events, handler } = build(1000, undefined, undefined, async () => [PKG]);
      await stream.poll(handler); // снимок: пакет выключен, активации нет
      active = [];
      await stream.poll(handler);
      expect(activations(events)).toBe(0);
      expect(events.filter((e) => e.kind === 'subscription-expired')).toHaveLength(1);
    });

    it('happy: включение без контейнера (forget) — ближайший опрос устанавливает приложение заново', async () => {
      const { stream, events, handler } = build(1000);
      await stream.poll(handler); // установка
      await stream.poll(handler);
      expect(activations(events)).toBe(1);
      stream.forget(PKG);
      await stream.poll(handler);
      expect(activations(events)).toBe(2);
    });
  });

  // Кнопка «Обновить» на странице приложения (04.12.2026): председатель ждёт
  // на странице, сверка версии идёт сразу, а ход установки узнаёт, что сверка кончилась.
  describe('внеочередная сверка версии', () => {
    const settle = async (until: () => boolean): Promise<void> => {
      for (let i = 0; i < 100 && !until(); i += 1) await new Promise((r) => setImmediate(r));
    };

    const buildWithRechecked = (rechecked: (packageId: string) => void) => {
      const token = new CatalogTenantToken();
      token.set('tenant-jwt');
      const versions: LatestVersionPort = { latestVersion: jest.fn(async () => latest) };
      const stream = new CatalogDeliveryEventStream(
        {
          catalogDeliveryBaseUrl: 'http://catalog-delivery:3001',
          coopname: 'voskhod',
          pollIntervalMs: 60_000,
          releasePollEvery: 50,
          rechecked,
        },
        token,
        versions,
      );
      return { stream, versions };
    };

    it('happy: сигнал после запуска потока — опрос идёт сразу, не дожидаясь планового', async () => {
      const { stream, versions } = buildWithRechecked(() => undefined);
      const sub = await stream.subscribe(async () => undefined);
      try {
        // Снимок закончен: поток отметил первый опрос, опрос освободился.
        await settle(() => (stream as unknown as { initialised: boolean }).initialised);
        for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
        stream.recheck(PKG);
        await settle(() => (versions.latestVersion as jest.Mock).mock.calls.length >= 1);
        expect(authHeaders).toHaveLength(2);
        expect(versions.latestVersion).toHaveBeenCalledWith(PKG);
      } finally {
        sub.unsubscribe();
      }
    });

    it('side: новой версии нет — ход установки получает «сверка окончена» по пакету из сигнала', async () => {
      const rechecked = jest.fn();
      const { stream } = buildWithRechecked(rechecked);
      const handler = jest.fn(async (_e: AppsContractEvent) => undefined);
      await stream.poll(handler); // снимок
      stream.recheck(PKG);
      expect(rechecked).not.toHaveBeenCalled();
      await stream.poll(handler);
      expect(rechecked).toHaveBeenCalledWith(PKG);
      expect(handler.mock.calls.filter(([e]) => e.kind === 'release-published')).toHaveLength(0);
    });

    it('break: сигнал до первого снимка — сверка ждёт снимка, отметка не снимается раньше времени', async () => {
      const rechecked = jest.fn();
      const { stream } = buildWithRechecked(rechecked);
      stream.recheck(PKG); // поток не запущен: внеочередного опроса нет, без ошибки
      await stream.poll(async () => undefined); // снимок: выпуски не сверяются
      expect(rechecked).not.toHaveBeenCalled();
      await stream.poll(async () => undefined);
      expect(rechecked).toHaveBeenCalledTimes(1);
    });
  });

  // 487-56, находки О7, О10 (05.12.2026).
  describe('повтор снятия и потолок повторов', () => {
    let now = 1_000_000;
    beforeEach(() => {
      now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });
    afterEach(() => jest.restoreAllMocks());

    it('break: [apps.lifecycle.break.04] снятие не удалось — следующий опрос снимает снова, после успеха снятий больше нет', async () => {
      const { stream } = build();
      const seen: string[] = [];
      let failRemoval = true;
      const handler = jest.fn(async (e: AppsContractEvent) => {
        seen.push(e.kind);
        if (e.kind === 'subscription-expired' && failRemoval) throw new Error('docker rm failed: daemon busy');
      });
      await stream.poll(handler);
      active = [];
      await stream.poll(handler);
      failRemoval = false;
      await stream.poll(handler);
      await stream.poll(handler);
      expect(seen.filter((k) => k === 'subscription-expired')).toHaveLength(2);
    });

    it('break: [apps.lifecycle.break.05] установка не удалась 5 раз подряд — сама больше не повторяется; «Повторить» запускает снова', async () => {
      const { stream } = build();
      const handler = jest.fn(async (e: AppsContractEvent) => {
        if (e.kind === 'subscription-activated') throw new Error('healthcheck timeout');
      });
      for (let i = 0; i < 8; i += 1) {
        await stream.poll(handler);
        now += 60 * 60_000;
      }
      expect(handler.mock.calls.filter(([e]) => e.kind === 'subscription-activated')).toHaveLength(5);
      stream.recheck(PKG);
      await stream.poll(handler);
      expect(handler.mock.calls.filter(([e]) => e.kind === 'subscription-activated')).toHaveLength(6);
    });

    it('break: [apps.lifecycle.break.06] обновление на версию не удалось 5 раз — эта версия сама не повторяется; следующий выпуск и «Повторить» — повторяются', async () => {
      const { stream } = build();
      const handler = jest.fn(async (e: AppsContractEvent) => {
        if (e.kind === 'release-published' && e.version === '1.1.0') throw new Error('healthcheck timeout');
      });
      await stream.poll(handler);
      await stream.poll(handler);
      latest = '1.1.0';
      for (let i = 0; i < 8; i += 1) await stream.poll(handler);
      const updates = () => handler.mock.calls.filter(([e]) => e.kind === 'release-published').map(([e]) => (e as { version: string }).version);
      expect(updates()).toEqual(['1.1.0', '1.1.0', '1.1.0', '1.1.0', '1.1.0']);
      stream.recheck(PKG);
      await stream.poll(handler);
      expect(updates()).toHaveLength(6);
      latest = '1.2.0';
      await stream.poll(handler);
      expect(updates()[updates().length - 1]).toBe('1.2.0');
    });
  });
});

