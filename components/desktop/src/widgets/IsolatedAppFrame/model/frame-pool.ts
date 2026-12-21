/**
 * Окна приложений каталога, которые стол держит между переходами (487-46,
 * слово владельца 04.12.2026).
 *
 * Раньше смена стола удаляла окно приложения: возврат на стол запускал
 * приложение заново — загрузка, запуск, первые запросы данных. Теперь окно
 * одно на приложение, на все его столы, и живёт до выхода пайщика. Страница
 * стола ставит на своё место метку; стол показывает окно приложения поверх
 * метки. Окно, чья метка ушла со страницы, скрыто, но работает: получает
 * события ленты и перечитывает данные. Переносить окно внутри страницы
 * нельзя: браузер при переносе загружает его заново, поэтому окна стоят в
 * одном постоянном месте макета.
 *
 * Скрытое окно получает отказ на команды, которые требуют глаз пайщика:
 * подпись документа, операцию с аккаунта, камеру. Иначе приложение подписало
 * бы документ или открыло окно поверх чужого стола, пока пайщик работает в
 * другом месте.
 */
import { markRaw, reactive } from 'vue';
import type { FrameView } from './frame-view';

/** Окно приложения в наборе: что рисовать и метка, поверх которой окно стоит. */
export interface PooledFrame {
  packageId: string;
  view: FrameView;
  /** Метка страницы стола; `null` — окно скрыто. */
  anchor: HTMLElement | null;
}

const state = reactive({
  frames: [] as PooledFrame[],
  /** Приложение, у которого в окне открыт диалог или панель; `null` — затемнения нет. */
  backdrop: null as string | null,
  /** Счётчик нажатий на затемнение стола: окно владельца затемнения закрывает свой диалог. */
  backdropClicks: 0,
  /**
   * Рамки во весь экран (09.12.2026): приложение сообщило в `init`, что
   * держит страницу на месте рамки само. Стол показывает такую рамку во весь
   * экран и обрезает её по месту страницы; размер рамки не меняется никогда.
   */
  full: [] as string[],
  /**
   * Приложение рамки во весь экран, у которого открыто окно: стол снимает
   * обрезку, окно встаёт поверх шапки и меню, экран затемняет сама рамка.
   */
  opened: null as string | null,
});

/** Окна набора в порядке первого открытия: порядок не меняется, окна не пересоздаются. */
export function pooledFrames(): readonly PooledFrame[] {
  return state.frames;
}

/**
 * Страница стола открыла приложение: окно приложения встаёт поверх метки.
 * Окна приложения ещё нет — стол его создаёт; есть — показывает с новыми
 * свойствами (другой стол того же приложения).
 */
export function showPooledFrame(view: FrameView, anchor: HTMLElement): void {
  const found = state.frames.find((frame) => frame.packageId === view.packageId);
  if (found) {
    found.view = view;
    found.anchor = markRaw(anchor);
    return;
  }
  state.frames.push({ packageId: view.packageId, view, anchor: markRaw(anchor) });
}

/**
 * Метка ушла со страницы: окно скрывается. Новая страница того же
 * приложения могла поставить свою метку раньше, чем ушла прежняя, — тогда
 * окно остаётся на новой метке.
 */
export function hidePooledFrame(packageId: string, anchor: HTMLElement): void {
  const found = state.frames.find((frame) => frame.packageId === packageId);
  if (found && found.anchor === anchor) found.anchor = null;
}

/** Выход пайщика или смена пользователя: окна прежнего пайщика удаляются все. */
export function resetPooledFrames(): void {
  state.frames.splice(0, state.frames.length);
  state.backdrop = null;
  state.full.splice(0, state.full.length);
  state.opened = null;
}

/**
 * Окно приложения открыло или закрыло свой диалог (команда моста `backdrop`,
 * 04.12.2026). Диалог в рамке затемняет только рамку; стол затемняет всё
 * вокруг и поднимает окно над затемнением — экран темнеет одним цветом, как
 * до выноса приложений. Закрытие чужого приложения затемнение не снимает.
 */
export function setFrameBackdrop(packageId: string, on: boolean): void {
  if (on) state.backdrop = packageId;
  else if (state.backdrop === packageId) state.backdrop = null;
  // Рамка во весь экран: открытое окно снимает обрезку, закрытое — возвращает.
  if (on && state.full.includes(packageId)) state.opened = packageId;
  else if (!on && state.opened === packageId) state.opened = null;
}

/** Приложение держит страницу на месте рамки само (`init` с `fullFrame`). */
export function setFrameFull(packageId: string, on: boolean): void {
  const at = state.full.indexOf(packageId);
  if (on && at < 0) state.full.push(packageId);
  if (!on && at >= 0) state.full.splice(at, 1);
}

/** Рамка приложения во весь экран. */
export function isFrameFull(packageId: string): boolean {
  return state.full.includes(packageId);
}

/** Приложение рамки во весь экран с открытым окном; `null` — окон нет. */
export function frameOpened(): string | null {
  return state.opened;
}

/** Место страницы приложения на экране и размер экрана — событие `layout` рамке. */
export interface FrameLayout {
  top: number;
  left: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

/**
 * Размер экрана для рамки во весь экран — без полосы прокрутки стола: рамка
 * с `inset: 0` занимает именно его, ширина окна браузера шире на полосу.
 */
export function frameViewport(): { width: number; height: number } {
  const root = document.documentElement;
  return { width: root.clientWidth || window.innerWidth, height: root.clientHeight || window.innerHeight };
}

/** Место страницы для рамки: положение метки и размер экрана. */
export function frameLayout(
  box: { top: number; left: number; width: number; height: number },
  viewport: { width: number; height: number },
): FrameLayout {
  return { ...box, viewportWidth: viewport.width, viewportHeight: viewport.height };
}

/**
 * Обрезка рамки во весь экран по месту страницы: `inset()` от краёв самой
 * рамки. Правый и нижний края — в процентах от рамки: рамку держит блок макета, он
 * бывает уже окна браузера на полосу прокрутки. Нажатия вне места страницы
 * доходят до стола.
 */
export function frameClip(box: { top: number; left: number; width: number; height: number }): string {
  const right = `calc(100% - ${box.left + box.width}px)`;
  const bottom = `calc(100% - ${box.top + box.height}px)`;
  return `inset(${box.top}px ${right} ${bottom} ${box.left}px)`;
}

/** Приложение, вокруг окна которого стол держит затемнение; `null` — затемнения нет. */
export function frameBackdrop(): string | null {
  return state.backdrop;
}

/** Команды моста, на которые скрытое окно получает отказ. */
const HIDDEN_REFUSED = new Set(['transact', 'scan', 'managePaymentMethods']);

/**
 * Отказ окну: только скрытому окну набора и только на подпись документа
 * (команда вне перечня исполнителей — запрос подписи), операцию с аккаунта и
 * камеру. Видимое окно — страница стола, вкладка участка, окно подписи
 * поверх стола — выполняет всё, как прежде; остальные команды скрытое окно
 * выполняет как видимое.
 */
export function hiddenFrameRefuses(hidden: boolean, method: string, handled: boolean): boolean {
  return hidden && (!handled || HIDDEN_REFUSED.has(method));
}

/**
 * Положение окна поверх метки; `null` — метки нет на экране (скрыта или вне макета).
 *
 * Низ окна не выходит за нижний край экрана (`viewportHeight`, 08.12.2026). Метка —
 * страница Quasar высотой «экран минус шапка стола»; над ней на странице участка
 * стоят строка роли и вкладки, и низ метки оказывался ниже края экрана на их высоту.
 * Прокрутка приложения кончалась раньше его последней строки, подвал окна
 * приложения с кнопкой «Подписать» стоял за краем, и прокрутить к нему было нельзя.
 */
export function anchorBox(
  rect: Pick<DOMRect, 'top' | 'left' | 'width' | 'height'> | null,
  viewportHeight?: number,
): { top: number; left: number; width: number; height: number } | null {
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  const top = Math.round(rect.top);
  const bottom = Math.round(rect.top + rect.height);
  const visibleBottom = viewportHeight && viewportHeight > top ? Math.min(bottom, Math.round(viewportHeight)) : bottom;
  return { top, left: Math.round(rect.left), width: Math.round(rect.width), height: visibleBottom - top };
}

/** Пайщик нажал на затемнение стола вокруг окна приложения. */
export function pressFrameBackdrop(): void {
  if (state.backdrop) state.backdropClicks += 1;
}

/** Нажатия на затемнение стола: окно, открывшее диалог, закрывает его. */
export function frameBackdropClicks(): number {
  return state.backdropClicks;
}
