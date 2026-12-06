/**
 * @fileoverview Custom SupergraphManager — Story 10.3b.
 *
 * Apollo Gateway по умолчанию через `IntrospectAndCompose` принимает
 * СТАТИЧЕСКИЙ список subgraph'ов на bootstrap'е. Polling-режим
 * подхватывает изменения СХЕМЫ у уже известных subgraph'ов, но НЕ
 * замечает появление НОВЫХ записей в registry — для них требуется
 * рестарт контейнера.
 *
 * Story 10.4 install pipeline пишет новые subgraph'ы в registry без
 * рестарта; чтобы gateway их видел, нужен SupergraphManager, который
 * на каждый tick re-читает registry, и если список (по `(name,url)`)
 * изменился — пересобирает supergraph и вызывает `update(newSdl)`.
 *
 * Apollo Gateway это поддерживает: `gateway: { supergraphSdl: fn }`,
 * где fn возвращает `{ supergraphSdl, cleanup }` и получает callback
 * `update`. См. https://www.apollographql.com/docs/federation/v2/api/apollo-gateway/#supergraphsdl
 *
 * Этот файл — переиспользуемый менеджер, отделённый от Apollo Gateway
 * API (его hook-fn в `gateway.module.ts` собирает менеджер и
 * передаёт в gateway). Сам менеджер не знает про gateway — он
 * работает с двумя портами: regsitry (читать список) и
 * supergraphComposer (собрать SDL из subgraph descriptors).
 */
import { Logger } from '@nestjs/common';
import type { SubgraphDescriptor } from './subgraph-registry.service';

/**
 * Порт композитора supergraph'а. Реальный impl делает introspection
 * subgraph URL'ов и compose через `@apollo/composition`. Тестовый
 * возвращает заранее заданный SDL.
 */
export interface SupergraphComposerPort {
  compose(subgraphs: ReadonlyArray<SubgraphDescriptor>): Promise<string>;
  /**
   * Отпечаток схем подграфов (хеш их текстов) без разбора и сведения.
   * Менеджер сверяет его на плановой проверке и собирает схему, только если
   * отпечаток изменился. Нет метода или он отказал — проверка идёт полной
   * сборкой, как раньше.
   */
  sdlFingerprint?(subgraphs: ReadonlyArray<SubgraphDescriptor>): Promise<string>;
}

/**
 * Минимальный API регистра, который нужен менеджеру.
 * Преднамеренно ужe, чем весь `SubgraphRegistryService` — менеджер
 * вообще не должен знать про писать/изменять записи.
 */
export interface SupergraphRegistryReader {
  listForCompose(): Promise<SubgraphDescriptor[]>;
}

export interface SupergraphManagerOptions {
  composer: SupergraphComposerPort;
  registry: SupergraphRegistryReader;
  /** Интервал опроса registry. Должен совпадать с polling'ом IntrospectAndCompose. */
  pollIntervalMs: number;
  /**
   * Раз во сколько тактов сверять саму схему, а не только состав реестра
   * (02.12.2026). Ядро или приложение перезапускается с новыми полями без
   * смены реестра — на стенде ядро пересобирается само, — и шлюз отдавал
   * старую схему: стол получал «Cannot query field». По умолчанию 6 (минута
   * при такте 10 с); 0 — не сверять.
   */
  sdlCheckEvery?: number;
  /**
   * Какая часть схемы — ядро: без неё шлюз схему не строит. Остальные части —
   * приложения каталога, недоступное приложение из схемы исключается.
   * По умолчанию ядро — запись с именем `core` или `core-…`.
   */
  isCore?: (subgraph: SubgraphDescriptor) => boolean;
}

export interface SupergraphManagerLifecycle {
  /** Начальный SDL для отдачи gateway'ю на bootstrap'е. */
  initialSdl: string;
  /**
   * Немедленный recompose вне расписания (POST /v1/internal/composition/refresh).
   * Возвращает `true`, если registry изменился и supergraph пересобран,
   * `false` — если состояние актуально. Ошибки composer'а пробрасываются.
   */
  forceRefresh(): Promise<boolean>;
  /**
   * Пересобрать схему, даже если состав реестра прежний. Обновление версии
   * приложения меняет его схему, а имя и адрес остаются теми же — отпечаток
   * реестра этого не видит, и шлюз отдавал схему прежней версии (25.11.2026).
   */
  forceRecompose(): Promise<void>;
  /**
   * Приложения, исключённые из схемы при последней сборке, с причиной:
   * недоступно, нарушает правило схемы, не сводится с ядром или с
   * установленными раньше приложениями.
   */
  excluded(): ReadonlyArray<ExcludedSubgraph>;
  /** Освободить таймер — gateway вызовет при shutdown'е. */
  cleanup(): Promise<void>;
}

export interface ExcludedSubgraph {
  name: string;
  packageId?: string;
  reason: string;
}

/**
 * Создаёт менеджер supergraph'а с динамическим refresh'ем по registry.
 *
 *  1. Делает первый compose(registry.listForCompose()) → возвращает
 *     `initialSdl` и сохраняет «текущее состояние» (отпечаток списка).
 *  2. Запускает setInterval, который на каждый tick читает registry;
 *     если отпечаток списка отличается от текущего — recompose и
 *     вызов `update(newSdl)`.
 *  3. `cleanup()` останавливает таймер.
 *
 * Идемпотентность: если registry вернул тот же список (по name+url) —
 * compose НЕ вызывается, экономим CPU и сеть (introspection).
 */
export async function createDynamicSupergraphManager(
  opts: SupergraphManagerOptions,
  update: (sdl: string) => void,
): Promise<SupergraphManagerLifecycle> {
  const logger = new Logger('DynamicSupergraphManager');
  let lastFingerprint = '';
  /** Исключённые при последней сборке приложения — чтобы не повторять предупреждение каждый такт. */
  let lastExcluded = '';
  /** Исключённые при последней сборке приложения с причиной — для страницы приложения. */
  let excluded: ExcludedSubgraph[] = [];

  const fingerprintOf = (subgraphs: ReadonlyArray<SubgraphDescriptor>): string =>
    subgraphs
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => `${s.name}:${s.url}`)
      .join('|');

  const isCore = opts.isCore ?? ((s: SubgraphDescriptor) => s.name === 'core' || s.name.startsWith('core-'));

  /**
   * Собрать схему, пережив недоступное приложение.
   *
   * Приложение каталога — чужой контейнер: он мог не подняться, упасть или
   * быть снят мимо оркестратора. До 26.11.2026 одна такая запись реестра
   * роняла сборку целиком: оркестратор не стартовал, перезапускался по кругу
   * и поэтому не мог ни переустановить это приложение, ни отдавать схему
   * остальных. Теперь приложение, с которым сборщик схему не строит, исключается;
   * в `included` — то, что вошло. Без ядра сборки по-прежнему нет.
   */
  const composeTolerant = async (
    subgraphs: ReadonlyArray<SubgraphDescriptor>,
  ): Promise<{ sdl: string; included: SubgraphDescriptor[] }> => {
    try {
      const sdl = await opts.composer.compose(subgraphs);
      if (lastExcluded) {
        logger.log('все приложения реестра снова в схеме');
        lastExcluded = '';
      }
      excluded = [];
      return { sdl, included: subgraphs.slice() };
    } catch (first) {
      const core = subgraphs.filter(isCore);
      const apps = subgraphs.filter((s) => !isCore(s));
      if (apps.length === 0) throw first;
      // Приложения сводятся по одному в порядке установки: каждое — с ядром и
      // уже вошедшими. Конфликт двух приложений исключает то, что установлено
      // позже, а не всю схему (03.12.2026: прежняя проверка пар «ядро +
      // приложение» пропускала конфликт двух приложений, и итоговая сборка
      // падала целиком).
      const included: SubgraphDescriptor[] = [...core];
      const out: ExcludedSubgraph[] = [];
      let sdl: string | undefined;
      for (const app of apps) {
        try {
          sdl = await opts.composer.compose([...included, app]);
          included.push(app);
        } catch (e) {
          out.push({ name: app.name, packageId: app.packageId, reason: e instanceof Error ? e.message : String(e) });
        }
      }
      excluded = out;
      // Одно сообщение на смену состава: приложение может лежать сутками, а
      // сборка повторяется каждый такт.
      const names = out.map((x) => `${x.name} (${x.reason})`).join('; ');
      if (names !== lastExcluded) {
        lastExcluded = names;
        if (names) logger.warn(`приложения исключены из схемы: ${names}`);
      }
      // Ни одно приложение не вошло: сборка одного ядра. Падает она — виновато
      // ядро, отказ прежний.
      return { sdl: sdl ?? (await opts.composer.compose(included)), included };
    }
  };

  /**
   * Отпечаток схем подграфов последней сборки (06.12.2026). Плановая проверка
   * раз в минуту собирала схему целиком — 2–6 с CPU, 0,1 ядра на каждом узле —
   * и только потом видела, что схема прежняя. Теперь сборка идёт, только когда
   * изменилась схема хотя бы одного подграфа.
   */
  let lastSdlPrint: string | null = null;
  const sdlPrintOf = async (subgraphs: ReadonlyArray<SubgraphDescriptor>): Promise<string | null> => {
    if (!opts.composer.sdlFingerprint) return null;
    try {
      return await opts.composer.sdlFingerprint(subgraphs);
    } catch {
      return null;
    }
  };

  const composeOnce = async (): Promise<string> => {
    const subgraphs = await opts.registry.listForCompose();
    const { sdl, included } = await composeTolerant(subgraphs);
    lastFingerprint = fingerprintOf(included);
    lastSdlPrint = await sdlPrintOf(subgraphs);
    return sdl;
  };

  const initialSdl = await composeOnce();
  let lastSdl = initialSdl;
  let ticks = 0;
  const sdlCheckEvery = opts.sdlCheckEvery ?? 6;

  const refreshIfChanged = async (): Promise<boolean> => {
    const subgraphs = await opts.registry.listForCompose();
    // Отпечаток — того, что вошло в схему. Пока приложение исключено, он
    // расходится с реестром, и каждый такт пробует собрать схему с ним снова.
    ticks += 1;
    const sameRegistry = fingerprintOf(subgraphs) === lastFingerprint;
    // Состав прежний: схему сверяем раз в sdlCheckEvery тактов — подграф мог
    // перезапуститься с новыми полями под тем же адресом.
    if (sameRegistry && (sdlCheckEvery <= 0 || ticks % sdlCheckEvery !== 0)) return false;
    // Состав прежний и схемы подграфов прежние — сводить нечего.
    const print = sameRegistry ? await sdlPrintOf(subgraphs) : null;
    if (print !== null && print === lastSdlPrint) return false;
    const { sdl, included } = await composeTolerant(subgraphs);
    if (sameRegistry) lastSdlPrint = print;
    const fp = fingerprintOf(included);
    if (fp === lastFingerprint) {
      // Исключённое приложение так и не ответило — схему не трогаем. Состав
      // реестра прежний — менять схему, только если изменилась сама схема.
      if (!sameRegistry || sdl === lastSdl) return false;
      logger.log('supergraph: схема подграфа изменилась при прежнем составе — recompose');
      lastSdl = sdl;
      update(sdl);
      return true;
    }
    logger.log(`supergraph registry changed (was ${lastFingerprint.split('|').length} subgraphs, now ${fp.split('|').length}) — recompose`);
    // ВАЖНО: fingerprint обновляем только ПОСЛЕ успешного compose.
    // Иначе при exception в composer'е следующий tick посчитает,
    // что состояние уже актуально (fp === lastFingerprint) и пропустит
    // retry — supergraph навсегда останется в устаревшем состоянии.
    lastFingerprint = fp;
    lastSdl = sdl;
    lastSdlPrint = await sdlPrintOf(subgraphs);
    update(sdl);
    return true;
  };

  const forceRecompose = async (): Promise<void> => {
    const subgraphs = await opts.registry.listForCompose();
    const { sdl, included } = await composeTolerant(subgraphs);
    lastFingerprint = fingerprintOf(included);
    lastSdl = sdl;
    lastSdlPrint = await sdlPrintOf(subgraphs);
    update(sdl);
    logger.log(`supergraph пересобран принудительно (${included.length} subgraphs)`);
  };

  const timer = setInterval(() => {
    void refreshIfChanged().catch((e) => {
      logger.error(`recompose tick failed: ${e instanceof Error ? e.message : String(e)}`);
    });
  }, opts.pollIntervalMs);

  return {
    initialSdl,
    forceRefresh: refreshIfChanged,
    forceRecompose,
    excluded: () => excluded.slice(),
    cleanup: async () => {
      clearInterval(timer);
    },
  };
}
