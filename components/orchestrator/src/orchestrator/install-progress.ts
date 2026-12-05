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

@Injectable()
export class InstallProgressService {
  private readonly logger = new Logger(InstallProgressService.name);
  private readonly running = new Map<string, InstallProgressItem>();
  private readonly failures = new Map<string, InstallFailureItem>();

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
      return await work();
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
    this.changed(packageId);
  }

  /** Пакет снят с узла: ни хода, ни неудач по нему нет. */
  forget(packageId: string): void {
    const wasRunning = this.running.delete(packageId);
    const hadFailure = this.failures.delete(packageId);
    if (wasRunning || hadFailure) this.changed(packageId);
  }

  private changed(packageId: string): void {
    if (this.notifier === undefined) return;
    void this.notifier.changed(packageId).catch((e: unknown) => {
      // Сигнал — подсказка «перечитай»: без него стол увидит перемену со следующим сигналом.
      this.logger.debug(`сигнал хода установки ${packageId} не передан: ${e instanceof Error ? e.message : String(e)}`);
    });
  }
}
