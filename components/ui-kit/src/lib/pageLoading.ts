/**
 * Загрузка страницы, которой ещё нет в кэше (487-42, слово владельца
 * 01.12.2026): стол и приложения показывают её одним способом — тонкой
 * полосой вдоль верхнего края и курсором «идёт загрузка». Крутилки нет.
 *
 * Полоса отображается, только если загрузка длится дольше PAGE_LOADING_DELAY_MS:
 * быстрые переходы её не показывают, и экран не моргает. Скелетон остаётся
 * за данными внутри уже загруженной страницы.
 *
 * Состояние одно на окно: несколько загрузок подряд держат полосу, пока не
 * закончится последняя.
 */
import { readonly, ref } from 'vue';

/** Задержка до показа полосы: загрузка короче — без индикатора. */
export const PAGE_LOADING_DELAY_MS = 250;
/** Класс на <html>, пока полоса видна: курсор «идёт загрузка». */
export const PAGE_LOADING_CLASS = 'page-loading';

const visible = ref(false);
let pending = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

function show(on: boolean): void {
  visible.value = on;
  if (typeof document !== 'undefined') document.documentElement.classList.toggle(PAGE_LOADING_CLASS, on);
}

/** Полоса загрузки видна. */
export const pageLoadingVisible = readonly(visible);

/**
 * Начать загрузку страницы; возвращает «готово». Повторный вызов «готово»
 * ничего не делает. На сервере (SSR) — пустая операция.
 */
export function startPageLoading(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  pending += 1;
  if (pending === 1 && timer === null) {
    // timing: ui — полоса только для загрузки длиннее задержки, быстрые переходы её не показывают
    timer = setTimeout(() => {
      timer = null;
      if (pending > 0) show(true);
    }, PAGE_LOADING_DELAY_MS);
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    pending = Math.max(0, pending - 1);
    if (pending > 0) return;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    show(false);
  };
}

/** Показать полосу на время обещания (загрузка кода страницы, первый запрос). */
export function trackPageLoading<T>(work: Promise<T>): Promise<T> {
  const done = startPageLoading();
  return work.finally(done);
}
