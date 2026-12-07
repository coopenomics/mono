/**
 * @fileoverview Поток событий каталога для watcher'а — опрос catalog-delivery
 * (Архитектура v5 каталога, 487-34).
 *
 * Контракт apps выведен: подписки кооператива ведёт провайдер, каталог
 * хранит их копию, выпуски живут в базе каталога. Оркестратор узнаёт о
 * переменах опросом catalog-delivery от имени своего кооператива:
 *
 *  - `GET /v1/subscriptions/active` (tenant JWT) — действующие подписки.
 *    Появилась — `subscription-activated`, пропала — `subscription-expired`.
 *    Продление подписки событием не считается: установка уже есть.
 *  - `dist-tags.latest` пакета в registry (через {@link LatestVersionPort}) —
 *    раз в `releasePollEvery` опросов. Сменилась версия — `release-published`.
 *    Каталог отдаёт версию уже с учётом scope выпуска для этого кооператива,
 *    поэтому событие идёт со scope `all`. Пропала версия — `release-withdrawn`.
 *
 * Первый удачный опрос — снимок: каждая действующая подписка выдаёт
 * `subscription-activated`, так узел доводится до состояния каталога после
 * перезапуска. Неудавшаяся обработка активации забывает подписку, и следующий
 * опрос выдаёт событие снова.
 */
import { Logger } from '@nestjs/common';
import type { AppsContractEvent, AppsContractEventStreamPort } from './ports';
import { AppConsentRequiredError } from '../orchestrator/ports';
import type { CatalogTenantToken } from './catalog-tenant-token';
import { CatalogOutageLog, type OutageLogLine } from './catalog-outage-log';

const REQUEST_TIMEOUT_MS = 10_000;

/** Последняя доступная кооперативу версия пакета; `null` — выпуска нет. */
export interface LatestVersionPort {
  latestVersion(packageId: string): Promise<string | null>;
}

export interface CatalogDeliveryEventStreamConfig {
  catalogDeliveryBaseUrl: string;
  coopname: string;
  pollIntervalMs: number;
  /** Версии выпусков проверяются раз в столько опросов подписок. */
  releasePollEvery: number;
  /**
   * Пакеты, которые уже стоят на узле к моменту старта. Первый опрос сверяет
   * их с действующими подписками: установленное без подписки снимается.
   * Без этого приложение, отписанное пока оркестратор был выключен, работало
   * бы на узле без срока.
   */
  installedPackages?: () => Promise<string[]>;
  /**
   * Пакеты, чей контейнер сейчас работает. Каждый опрос сверяет с ним
   * приложения, которые оркестратор считает установленными: контейнер,
   * остановленный или удалённый мимо оркестратора (ручной `docker rm`, чистка
   * узла), ставится заново. До 26.11.2026 сверки не было, и такое приложение
   * не работало до перезапуска оркестратора.
   */
  runningPackages?: () => Promise<string[]>;
  /**
   * Приложения, выключенные председателем (487-42): их контейнер остановлен
   * намеренно. Опрос их не переустанавливает и не обновляет — новая версия
   * установится после включения.
   */
  stoppedPackages?: () => Promise<string[]>;
  /**
   * Версии, установленные на узле: пакет → версия из реестра оркестратора.
   * Первое наблюдение версии пакета сверяется с установленной: выпуск,
   * вышедший между стартом оркестратора и первой проверкой выпусков, иначе
   * запоминался бы как известный, и обновление не наступало никогда
   * (03.12.2026, «Кооперативный участок» 0.2.0 на стенде 5 остался на 0.1.1).
   */
  installedVersions?: () => Promise<Map<string, string>>;
  /**
   * Опрос сверил версии пакета по сигналу ядра (кнопка «Обновить»,
   * согласие на права, включение): ход установки снимает отметку «сверяет»,
   * если новой версии не нашлось.
   */
  rechecked?: (packageId: string) => void;
}

interface ActiveSubscriptionWire {
  package_id: string;
  state: 'trial' | 'active' | 'expired';
  end_at: string;
}

/** Потолок паузы между попытками установки одного пакета. */
const RETRY_MAX_MS = 10 * 60_000;

/**
 * Столько неудач одной версии подряд — и наблюдатель перестаёт устанавливать её сам
 * (487-56, находка О10): сломанный выпуск не занимает каждый опрос. Повтор —
 * кнопкой «Повторить» ({@link CatalogDeliveryEventStream.recheck}) или новым выпуском.
 */
export const INSTALL_RETRY_LIMIT = 5;

export class CatalogDeliveryEventStream implements AppsContractEventStreamPort {
  private readonly logger = new Logger(CatalogDeliveryEventStream.name);
  /** Пакеты, у которых контейнер видели работающим. */
  private readonly containerSeen = new Set<string>();
  private knownSubs = new Set<string>();
  private knownVersions = new Map<string, string>();
  /**
   * Пакеты, у которых модератор отозвал все выпуски (решение владельца
   * 06.12.2026, находка О12): приложение снято с узла, подписка остаётся.
   * Пока выпуска нет, сторож контейнеров его не устанавливает; новый выпуск
   * устанавливает приложение заново как новую подписку.
   */
  private withdrawn = new Set<string>();
  /**
   * Неудачные установки: сколько раз подряд упала и когда пробовать снова.
   * Первая неудача повторяется следующим опросом, дальше пауза удваивается
   * до RETRY_MAX_MS: сломанный образ не должен дёргать реестр каждый опрос.
   */
  private failedInstalls = new Map<string, { count: number; retryAt: number }>();
  /**
   * Неудачные снятия (487-56, находка О7): подписки нет, а приложение осталось
   * на узле. Повтор — с той же паузой, что у установки.
   */
  private failedRemovals = new Map<string, { count: number; retryAt: number }>();
  /** Неудачные обновления по паре «пакет@версия»: после потолка версия сама не повторяется. */
  private failedUpdates = new Map<string, number>();
  /**
   * Пакеты, по которым ядро просит повторить установку ближайшим опросом:
   * председатель дал согласие на права, ждать планового опроса выпусков незачем.
   */
  private readonly recheckQueue = new Set<string>();
  private initialised = false;
  private polls = 0;
  /** Внеочередной опрос по сигналу ядра: версия сверяется сейчас, а не плановым опросом. */
  private kick: (() => Promise<void>) | null = null;
  /** Короткий перезапуск каталога — предупреждение, долгий перерыв — ошибка. */
  private readonly outage = new CatalogOutageLog();

  constructor(
    private readonly cfg: CatalogDeliveryEventStreamConfig,
    private readonly token: CatalogTenantToken,
    private readonly versions: LatestVersionPort,
  ) {}

  async subscribe(
    handler: (e: AppsContractEvent) => Promise<void>,
  ): Promise<{ unsubscribe(): void }> {
    let stopped = false;
    let inFlight = false;
    const tick = async (): Promise<void> => {
      if (stopped || inFlight || this.token.get() === null) return;
      inFlight = true;
      try {
        await this.poll(handler);
        this.report(this.outage.succeeded(Date.now()));
      } catch (e) {
        this.report(this.outage.failed(Date.now(), e instanceof Error ? e.message : String(e)));
      } finally {
        inFlight = false;
      }
    };
    this.kick = tick;
    void tick();
    // timing: schedule — опрос каталога; событий каталог узлу не присылает
    const timer = setInterval(() => void tick(), this.cfg.pollIntervalMs);
    return {
      unsubscribe: () => {
        stopped = true;
        this.kick = null;
        clearInterval(timer);
      },
    };
  }

  private report(line: OutageLogLine | null): void {
    if (!line) return;
    if (line.level === 'error') this.logger.error(line.text);
    else if (line.level === 'warn') this.logger.warn(line.text);
    else this.logger.log(line.text);
  }

  /**
   * Повторить установку пакета ближайшим опросом: пауза после неудачи
   * снимается, версии сверяются без ожидания планового опроса выпусков.
   */
  recheck(packageId: string): void {
    this.failedInstalls.delete(packageId);
    for (const key of this.failedUpdates.keys()) if (key.startsWith(`${packageId}@`)) this.failedUpdates.delete(key);
    this.recheckQueue.add(packageId);
    // Председатель ждёт на странице приложения: опрос идёт сразу. Идущий опрос
    // внеочередной не запускает — очередь разберёт следующий плановый.
    void this.kick?.();
  }

  /** Пауза перед повтором: первый повтор — сразу, дальше удваивается до {@link RETRY_MAX_MS}. */
  private retryDelay(count: number): number {
    return count <= 1 ? 0 : Math.min(this.cfg.pollIntervalMs * 2 ** (count - 1), RETRY_MAX_MS);
  }

  forget(packageId: string): void {
    this.failedInstalls.delete(packageId);
    this.knownSubs.delete(packageId);
    this.containerSeen.delete(packageId);
    this.recheckQueue.add(packageId);
  }

  /** @internal exposed для юнит-тестов. */
  async poll(handler: (e: AppsContractEvent) => Promise<void>): Promise<void> {
    const live = await this.fetchLive();
    if (!this.initialised && this.cfg.installedPackages !== undefined) {
      for (const packageId of await this.cfg.installedPackages()) {
        // Установленное без подписки ниже получит subscription-expired.
        if (!live.has(packageId)) this.knownSubs.add(packageId);
      }
    }
    const stopped = new Set((await this.cfg.stoppedPackages?.()) ?? []);
    await this.dropVanishedContainers(live, stopped);
    const events: AppsContractEvent[] = [];
    const activation = new Map<AppsContractEvent, string>();

    const now = Date.now();
    const postponed = new Set<string>();
    for (const [packageId, endAtUnix] of live) {
      if (this.knownSubs.has(packageId)) continue;
      // Выключенное приложение не устанавливается: председатель включит —
      // оркестратор запустит контейнер либо забудет установку (forget).
      if (stopped.has(packageId)) continue;
      const failed = this.failedInstalls.get(packageId);
      if (failed !== undefined && failed.retryAt > now) {
        // Пауза после неудачи ещё идёт: подписку не считаем установленной.
        postponed.add(packageId);
        continue;
      }
      const e: AppsContractEvent = {
        kind: 'subscription-activated',
        coopname: this.cfg.coopname,
        packageId,
        expiresAtUnix: endAtUnix,
        blockNum: 0,
      };
      events.push(e);
      activation.set(e, packageId);
    }
    const removalPending = new Set<string>();
    for (const packageId of this.knownSubs) {
      if (!live.has(packageId)) {
        const failedRemoval = this.failedRemovals.get(packageId);
        if (failedRemoval !== undefined && failedRemoval.retryAt > now) {
          // Пауза после неудачного снятия: пакет ждёт следующей попытки.
          removalPending.add(packageId);
          continue;
        }
        events.push({ kind: 'subscription-expired', coopname: this.cfg.coopname, packageId, blockNum: 0 });
        this.knownVersions.delete(packageId);
      }
    }
    this.knownSubs = new Set([...[...live.keys()].filter((id) => !postponed.has(id)), ...removalPending]);
    for (const packageId of this.failedRemovals.keys()) {
      // Подписка вернулась — снимать нечего.
      if (live.has(packageId)) this.failedRemovals.delete(packageId);
    }
    for (const packageId of this.failedInstalls.keys()) {
      // Подписка пропала — устанавливать нечего, счётчик неудач не нужен.
      if (!live.has(packageId)) this.failedInstalls.delete(packageId);
    }

    // Версия до события: неудачное обновление возвращает её, и следующий опрос
    // выпусков повторяет обновление. Без этого сбой обновления ждал перезапуска оркестратора.
    const previousVersion = new Map<AppsContractEvent, { packageId: string; version: string | undefined }>();
    const rechecked: string[] = [];
    if (this.initialised && (this.polls % this.cfg.releasePollEvery === 0 || this.recheckQueue.size > 0)) {
      // Выключенные приложения не обновляются: версия не запоминается, и
      // после включения опрос выпусков обновит приложение.
      const updatable = new Map([...live].filter(([packageId]) => !stopped.has(packageId)));
      rechecked.push(...this.recheckQueue);
      this.recheckQueue.clear();
      events.push(...(await this.releaseEvents(updatable, previousVersion)));
    }
    this.polls += 1;
    this.initialised = true;

    for (const e of events) {
      const packageId = activation.get(e);
      try {
        await handler(e);
        if (packageId !== undefined) this.failedInstalls.delete(packageId);
        if (e.kind === 'subscription-expired') this.failedRemovals.delete(e.packageId);
        if (e.kind === 'release-published') this.failedUpdates.delete(`${e.packageId}@${e.version}`);
      } catch (err) {
        const failure = `handler failed on ${e.kind} ${'packageId' in e ? e.packageId : ''}: ${err instanceof Error ? err.message : String(err)}`;
        // Ожидание согласия председателя — не сбой: приложение ставится после ответа.
        if (err instanceof AppConsentRequiredError) this.logger.warn(failure);
        else this.logger.error(failure);
        if (packageId !== undefined) {
          this.knownSubs.delete(packageId);
          const count = (this.failedInstalls.get(packageId)?.count ?? 0) + 1;
          // После потолка неудач версия ждёт «Повторить» или новый выпуск.
          const retryAt = count >= INSTALL_RETRY_LIMIT ? Number.POSITIVE_INFINITY : Date.now() + this.retryDelay(count);
          if (count === INSTALL_RETRY_LIMIT) {
            this.logger.error(`установка ${packageId} не удалась ${count} раз подряд — сама больше не повторяется до «Повторить» или нового выпуска`);
          }
          this.failedInstalls.set(packageId, { count, retryAt });
        }
        if (e.kind === 'subscription-expired') {
          // Снятие не удалось — пакет остаётся известным, следующий опрос снимает снова.
          this.knownSubs.add(e.packageId);
          const count = (this.failedRemovals.get(e.packageId)?.count ?? 0) + 1;
          this.failedRemovals.set(e.packageId, { count, retryAt: Date.now() + this.retryDelay(count) });
        }
        const update = previousVersion.get(e);
        if (update !== undefined && e.kind === 'release-published') {
          const key = `${update.packageId}@${e.version}`;
          const count = (this.failedUpdates.get(key) ?? 0) + 1;
          this.failedUpdates.set(key, count);
          if (count === INSTALL_RETRY_LIMIT) {
            this.logger.error(`обновление ${key} не удалось ${count} раз подряд — само больше не повторяется до «Повторить» или нового выпуска`);
          }
        }
        if (update !== undefined) {
          if (update.version === undefined) this.knownVersions.delete(update.packageId);
          else this.knownVersions.set(update.packageId, update.version);
        }
      }
    }
    for (const packageId of rechecked) this.cfg.rechecked?.(packageId);
  }

  /**
   * Забыть установку приложения, чей контейнер перестал работать: этот же
   * опрос поставит его заново как новую подписку.
   *
   * Сверяются только пакеты, у которых контейнер уже видели работающим:
   * приложение без бэкенда контейнера не имеет, и переустанавливать его
   * каждый опрос незачем.
   */
  private async dropVanishedContainers(live: Map<string, number>, stopped: Set<string>): Promise<void> {
    if (this.cfg.runningPackages === undefined) return;
    const running = new Set(await this.cfg.runningPackages());
    for (const packageId of this.containerSeen) {
      if (!live.has(packageId) || stopped.has(packageId)) {
        // Подписки нет либо контейнер остановлен председателем: не переустанавливать.
        this.containerSeen.delete(packageId);
      } else if (this.withdrawn.has(packageId)) {
        // Выпуск отозван, приложение снято намеренно: не переустанавливать.
        this.containerSeen.delete(packageId);
      } else if (!running.has(packageId) && this.knownSubs.has(packageId)) {
        this.logger.warn(`контейнер приложения ${packageId} не работает — устанавливаю заново`);
        this.knownSubs.delete(packageId);
        this.containerSeen.delete(packageId);
      }
    }
    for (const packageId of running) {
      if (live.has(packageId) && !this.withdrawn.has(packageId)) this.containerSeen.add(packageId);
    }
  }

  /**
   * Смена версии у действующих подписок. Первое наблюдение версии события не
   * даёт: установку при активации ведёт `subscription-activated`.
   */
  private async releaseEvents(
    live: Map<string, number>,
    previousVersion: Map<AppsContractEvent, { packageId: string; version: string | undefined }>,
  ): Promise<AppsContractEvent[]> {
    const events: AppsContractEvent[] = [];
    let installed: Map<string, string> | undefined;
    for (const packageId of live.keys()) {
      let version: string | null;
      try {
        version = await this.versions.latestVersion(packageId);
      } catch (e) {
        this.logger.warn(`версия ${packageId} не получена: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      const prev = this.knownVersions.get(packageId);
      if (version === null) {
        if (prev !== undefined) {
          events.push({ kind: 'release-withdrawn', packageId, version: prev, blockNum: 0 });
          this.knownVersions.delete(packageId);
          this.withdrawn.add(packageId);
        }
        continue;
      }
      if (this.withdrawn.delete(packageId)) {
        // После отзыва вышел новый выпуск: ближайший опрос устанавливает приложение
        // как новую подписку.
        this.knownSubs.delete(packageId);
        continue;
      }
      // Первое наблюдение сравнивается с установленной версией.
      if (prev === undefined && this.cfg.installedVersions !== undefined) {
        installed ??= await this.cfg.installedVersions().catch(() => new Map<string, string>());
      }
      const base = prev ?? installed?.get(packageId);
      if (base !== undefined && base !== version && (this.failedUpdates.get(`${packageId}@${version}`) ?? 0) >= INSTALL_RETRY_LIMIT) {
        // Эта версия не встала столько раз подряд: ждёт «Повторить» или следующий выпуск.
        continue;
      }
      if (base !== undefined && base !== version) {
        const e: AppsContractEvent = { kind: 'release-published', packageId, version, scopeType: 'all', blockNum: 0 };
        events.push(e);
        previousVersion.set(e, { packageId, version: prev });
      }
      this.knownVersions.set(packageId, version);
    }
    return events;
  }

  /** Действующие подписки: пакет → конец срока, unix-секунды. */
  private async fetchLive(): Promise<Map<string, number>> {
    const ctrl = new AbortController();
    // timing: timeout — запрос к каталогу не держит опрос дольше 10 секунд
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const resp = await fetch(`${this.cfg.catalogDeliveryBaseUrl}/v1/subscriptions/active`, {
        headers: { Authorization: `Bearer ${this.token.require()}` },
        signal: ctrl.signal,
      });
      if (!resp.ok) {
        throw new Error(`catalog-delivery GET /v1/subscriptions/active → HTTP ${resp.status}`);
      }
      const body = (await resp.json()) as { subscriptions?: ActiveSubscriptionWire[] };
      const live = new Map<string, number>();
      for (const s of body.subscriptions ?? []) {
        if (s.state === 'expired') continue;
        live.set(s.package_id, Math.floor(Date.parse(s.end_at) / 1000) || 0);
      }
      return live;
    } finally {
      clearTimeout(timer);
    }
  }
}
