/**
 * Когда показать рамку приложения вместо каркаса загрузки (06.12.2026).
 *
 * Раньше рамка открывалась по событию `load`. При адресе версии (`src`) к
 * этому моменту загружен только HTML приложения: тему стола оно получает
 * позже, в ответе на команду моста `init`, а до того страница рисуется в
 * светлой теме Quasar. На тёмной теме стола при первом входе и при переходе
 * между приложениями пайщик видел белую вспышку («Кооперативный участок»,
 * «Стол заказов»).
 *
 * Теперь рамка открывается, когда приложение уже в теме стола:
 * - после ответа на `init` — на следующей команде приложения (первый запрос
 *   данных идёт после монтирования, тема к нему применена);
 * - запасной срок после `init` — приложение без запросов при старте;
 * - запасной срок после `load` — страница не зовёт `init` (рамка без моста).
 */

/** Запасной срок после ответа на `init`: тема применяется синхронно, монтирование занимает доли секунды. */
export const REVEAL_AFTER_INIT_MS = 400;
/**
 * Запасной срок после `load` для страницы без моста: держится достаточно долго,
 * чтобы сборка/загрузка JS рамки (особенно в dev-режиме без кэша) успела дойти
 * до `init`, не снимая полосу загрузки и не открывая пустой экран раньше времени.
 */
export const REVEAL_WITHOUT_BRIDGE_MS = 30_000;

type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const browserTimers: Timers = {
  // timing: ui — запасной срок показа рамки, если приложение не подало знака
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface FrameReveal {
  /** Браузер загрузил документ рамки. */
  loaded(): void;
  /** Стол ответил на `init`: тема передана приложению. */
  initAnswered(): void;
  /** Приложение прислало команду моста. */
  request(method: string): void;
  /** Рамка грузит новую версию — снова каркас. */
  reset(): void;
  /** Снять таймеры (рамка закрыта). */
  dispose(): void;
}

/**
 * Состояние показа рамки. `show` вызывается один раз за загрузку версии;
 * после `reset` — снова.
 */
export function createFrameReveal(show: () => void, timers: Timers = browserTimers): FrameReveal {
  let shown = false;
  let themed = false;
  let timer: unknown = null;

  const stopTimer = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  const reveal = () => {
    if (shown) return;
    shown = true;
    stopTimer();
    show();
  };
  const after = (ms: number) => {
    stopTimer();
    timer = timers.set(reveal, ms);
  };

  return {
    loaded() {
      if (!shown && !themed) after(REVEAL_WITHOUT_BRIDGE_MS);
    },
    initAnswered() {
      if (shown) return;
      themed = true;
      after(REVEAL_AFTER_INIT_MS);
    },
    request(method) {
      if (themed && method !== 'init') reveal();
    },
    reset() {
      stopTimer();
      shown = false;
      themed = false;
    },
    dispose() {
      stopTimer();
    },
  };
}
