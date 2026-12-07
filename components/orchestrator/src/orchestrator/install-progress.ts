/**
 * @fileoverview Ход установки и обновления приложений на узле (04.12.2026).
 *
 * Оркестратор устанавливает новую версию сам: опрос каталога замечает выпуск и
 * ведёт установку — загрузка образа, запуск контейнера, проверка работы,
 * подключение стола. До этой записи стол знал только итог: страница
 * приложения показывала «Доступна 0.2.11» без кнопки, пока узел уже устанавливал
 * эту версию, и после установки — прежнюю версию до перезахода (слово
 * владельца 04.12.2026: если обновление идёт само, стол показывает его ход).
 *
 * Здесь — состояние в памяти: какая версия устанавливается и на каком шаге, и чем
 * кончилась последняя неудачная попытка. Перезапуск оркестратора состояние
 * стирает: первый же опрос каталога ведёт установку заново и снова его заполняет.
 * Каждая перемена — сигнал ядру: стол перечитывает витрину по ленте узла.
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { InstallFailureReason } from './install-orchestrator.service';

/**
 * Шаг установки:
 *  - `check` — узел сверяет версию с каталогом по просьбе председателя;
 *  - `pull` — загрузка образа приложения;
 *  - `start` — запуск контейнера новой версии;
 *  - `health` — проверка, что новая версия отвечает;
 *  - `frontend` — загрузка стола приложения.
 */
export type InstallPhase = 'check' | 'pull' | 'start' | 'health' | 'frontend';

export interface InstallProgressItem {
  packageId: string;
  /** Ставящаяся версия; `null` — узел ещё сверяет версию с каталогом. */
  version: string | null;
  phase: InstallPhase;
  startedAt: string;
}

export interface InstallFailureItem {
  packageId: string;
  version: string;
  reason: InstallFailureReason;
  /** Текст отказа для оператора узла (487-56, находка О10); стол показывает причину по коду. */
  error?: string;
  at: string;
}

/** Сообщить ядру, что ход установки пакета изменился: ядро шлёт столу сигнал ленты. */
export interface InstallProgressNotifierPort {
  changed(packageId: string): Promise<void>;
}

export const INSTALL_PROGRESS_NOTIFIER = Symbol('InstallProgressNotifierPort');

/**
 * Отметка «сверяет», которую опрос так и не разобрал (каталог недоступен,
 * токена каталога ещё нет), снимается через столько: иначе стол показывал бы
 * сверку без конца. Плановый опрос идёт раз в 15 секунд.
 */
const CHECK_STALE_MS = 2 * 60_000;

/**
 * Неудача, которая тревогой не считается: версия ждёт согласия председателя
 * на новые права, прежняя версия работает.
 */
const NOT_A_FAILURE: ReadonlySet<string> = new Set(['consent-required']);

/** Серия неудач пакета: с какого момента версия не устанавливается и сколько попыток. */
interface FailureStreak {
  since: number;
  version: string;
  reason: string;
  attempts: number;
}

@Injectable()
export class InstallProgressService {
  private readonly logger = new Logger(InstallProgressService.name);
  private readonly running = new Map<string, InstallProgressItem>();
  private readonly failures = new Map<string, InstallFailureItem>();
  /**
   * Счётчики для метрик (07.12.2026, находка О10 аудита каталога): неудачную
   * установку прежде видел только стол, оператор узла о ней не знал. Серия
   * неудач держится до успешной установки или снятия пакета, а не до новой
   * попытки — иначе тревога «не устанавливается дольше 30 минут» сбрасывалась бы
   * каждые 15 секунд.
   */
  private readonly successTotal = new Map<string, number>();
  private readonly failureTotal = new Map<string, { packageId: string; reason: string; count: number }>();
  private readonly streaks = new Map<string, FailureStreak>();

  constructor(
    @Optional() @Inject(INSTALL_PROGRESS_NOTIFIER) private readonly notifier?: InstallProgressNotifierPort,
  ) {}

  /** Идущие установки и последние неудачи. */
  snapshot(now: number = Date.now()): { installing: InstallProgressItem[]; failures: InstallFailureItem[] } {
    for (const item of this.running.values()) {
      if (item.phase === 'check' && now - Date.parse(item.startedAt) > CHECK_STALE_MS) this.running.delete(item.packageId);
    }
    return { installing: [...this.running.values()], failures: [...this.failures.values()] };
  }

  /**
   * Вести установку пакета от начала до конца: шаги внутри отмечает
   * {@link step}. Новая попытка стирает прежнюю неудачу; неудачу этой попытки
   * записывает сама установка ({@link failed}) — с причиной, которую видит стол.
   */
  async track<T>(packageId: string, version: string | null, work: () => Promise<T>): Promise<T> {
    this.failures.delete(packageId);
    this.running.set(packageId, { packageId, version, phase: 'pull', startedAt: new Date().toISOString() });
    this.changed(packageId);
    try {
      const result = await work();
      if (!this.failures.has(packageId)) this.succeeded(packageId);
      return result;
    } catch (e) {
      if (!this.failures.has(packageId)) this.countFailure(packageId, version ?? '', 'error');
      throw e;
    } finally {
      this.running.delete(packageId);
      this.changed(packageId);
    }
  }

  /** Отметить шаг идущей установки; установка, которую никто не ведёт, отметок не получает. */
  step(packageId: string, phase: InstallPhase, version?: string): void {
    const current = this.running.get(packageId);
    if (current === undefined || current.phase === phase) return;
    this.running.set(packageId, { ...current, phase, version: version ?? current.version });
    this.changed(packageId);
  }

  /**
   * Председатель попросил обновить приложение: узел сверяет версию с каталогом
   * ближайшим опросом. Идущую установку отметка не трогает.
   */
  queue(packageId: string): void {
    if (this.running.has(packageId)) return;
    this.running.set(packageId, { packageId, version: null, phase: 'check', startedAt: new Date().toISOString() });
    this.changed(packageId);
  }

  /** Опрос сверил версии: отметка «сверяет» без начатой установки снимается — новой версии нет. */
  settle(packageId: string): void {
    if (this.running.get(packageId)?.phase !== 'check') return;
    this.running.delete(packageId);
    this.changed(packageId);
  }

  /** Установка версии не удалась: причина остаётся до следующей попытки установить пакет. */
  failed(packageId: string, version: string, reason: InstallFailureReason, error?: string): void {
    this.failures.set(packageId, { packageId, version, reason, ...(error ? { error } : {}), at: new Date().toISOString() });
    this.countFailure(packageId, version, reason);
    this.changed(packageId);
  }

  /** Пакет снят с узла: ни хода, ни неудач по нему нет. */
  forget(packageId: string): void {
    const wasRunning = this.running.delete(packageId);
    const hadFailure = this.failures.delete(packageId);
    this.streaks.delete(packageId);
    if (wasRunning || hadFailure) this.changed(packageId);
  }

  /**
   * Метрики установок в текстовом виде Prometheus. Таймер узла читает их раз
   * в минуту и кладёт в node_exporter; тревога — серия неудач дольше 30 минут.
   */
  metrics(coopname: string): string {
    const coop = `coopname="${label(coopname)}"`;
    const lines = [
      '# HELP orchestrator_install_success_total Успешные установки версий приложений',
      '# TYPE orchestrator_install_success_total counter',
      ...[...this.successTotal].map(([pkg, n]) => `orchestrator_install_success_total{${coop},package="${label(pkg)}"} ${n}`),
      '# HELP orchestrator_install_failures_total Неудачные попытки установки по причинам',
      '# TYPE orchestrator_install_failures_total counter',
      ...[...this.failureTotal.values()].map(
        (f) => `orchestrator_install_failures_total{${coop},package="${label(f.packageId)}",reason="${label(f.reason)}"} ${f.count}`,
      ),
      '# HELP orchestrator_install_failing_since_seconds Время первой неудачи текущей серии: версия не устанавливается с этого момента',
      '# TYPE orchestrator_install_failing_since_seconds gauge',
      ...[...this.streaks].map(
        ([pkg, st]) =>
          `orchestrator_install_failing_since_seconds{${coop},package="${label(pkg)}",version="${label(st.version)}",reason="${label(st.reason)}"} ${Math.floor(st.since / 1000)}`,
      ),
      '# HELP orchestrator_install_failing_attempts Число неудачных попыток подряд в текущей серии',
      '# TYPE orchestrator_install_failing_attempts gauge',
      ...[...this.streaks].map(([pkg, st]) => `orchestrator_install_failing_attempts{${coop},package="${label(pkg)}"} ${st.attempts}`),
    ];
    return lines.join('\n') + '\n';
  }

  private succeeded(packageId: string): void {
    this.successTotal.set(packageId, (this.successTotal.get(packageId) ?? 0) + 1);
    this.streaks.delete(packageId);
  }

  private countFailure(packageId: string, version: string, reason: string): void {
    const key = `${packageId}\u0000${reason}`;
    const total = this.failureTotal.get(key);
    this.failureTotal.set(key, { packageId, reason, count: (total?.count ?? 0) + 1 });
    if (NOT_A_FAILURE.has(reason)) {
      this.streaks.delete(packageId);
      return;
    }
    const streak = this.streaks.get(packageId);
    this.streaks.set(packageId, { since: streak?.since ?? Date.now(), version, reason, attempts: (streak?.attempts ?? 0) + 1 });
  }

  private changed(packageId: string): void {
    if (this.notifier === undefined) return;
    void this.notifier.changed(packageId).catch((e: unknown) => {
      // Сигнал — подсказка «перечитай»: без него стол увидит перемену со следующим сигналом.
      this.logger.debug(`сигнал хода установки ${packageId} не передан: ${e instanceof Error ? e.message : String(e)}`);
    });
  }
}

/** Значение метки Prometheus: обратная косая, кавычка и перевод строки экранируются. */
function label(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}
