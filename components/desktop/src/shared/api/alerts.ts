import { Notify } from 'quasar';
import { extractGraphQLErrorMessages } from './errors';
import { formatAssetsInText } from 'src/shared/lib/utils/formatAsset2Digits';
import { sanitizeBlockchainError } from 'src/shared/lib/utils/sanitizeBlockchainError';
import { t } from 'src/shared/i18n';

/**
 * Canon-тосты платформы. Единый визуал и поведение для всех типов
 * уведомлений: бизнес-успех, бизнес-ошибка, входящее in-app уведомление.
 *
 * Канон (см. shared/MONO Design System.html → .toast):
 *  - Позиция: правый НИЖНИЙ угол (bottom-right).
 *  - Контейнер: тёмный фон (var(--p-ink) для нейтрального; deep-tinted
 *    #052e16 / #4c0a0a / #3d2400 / #0c1e3f для positive/negative/warning
 *    /info), светлый текст, ЦВЕТНАЯ иконка по типу.
 *  - Иконка слева, заголовок + опциональный sub.
 *  - Закрытие крестиком справа, авто-таймаут.
 *
 * Стилистические override-ы — централизованно в `quasar-canon.css`
 * (.q-notification + .q-notification.bg-*). Здесь только тип + контент.
 */

const POSITION = 'bottom-right' as const;
const TIMEOUT_INFO = 5000;
const TIMEOUT_ERROR = 7000;

// Цвет close-крестика и CTA-action не задаём — они наследуют светлый
// тон от тёмного фона тоста (см. .q-notification в quasar-canon.css).
const CLOSE_ACTION = {
  icon: 'close',
  round: true,
  size: 'sm',
  flat: true,
  // Класс нужен тосту с действиями: там крестик уезжает в правый верхний угол
  // (см. .q-notification--cta в quasar-canon.css). В обычных тостах ни на что
  // не влияет.
  class: 'q-notification__close-btn',
  handler: (): void => {
    /* dismiss */
  },
};

export function SuccessAlert(
  message: string,
  action?: {
    text?: string;
    icon?: string;
    handler: () => void;
  },
  /**
   * Тонкая настройка тоста с действием.
   *
   * `caption` — вторая строка с подробностями («что именно добавлено»): одна
   * фраза-заголовок оставляет человека гадать, сработало ли ровно то, что он
   * задумал. `dismissText` — мягкий отказ рядом с CTA («Продолжить заказы»):
   * без него единственная кнопка выглядит безальтернативной, хотя остаться на
   * месте — такой же нормальный сценарий.
   */
  options?: {
    caption?: string;
    dismissText?: string;
  },
): void {
  const ctaAction = action
    ? {
        ...(action.text ? { label: action.text } : { icon: action.icon || 'launch' }),
        size: 'sm',
        flat: true,
        // Контур + акцентная подпись — CTA не теряется рядом с заголовком
        // (жалоба 2026-08-02: «Добавлено в корзину» и «В корзину» сливались в
        // одну строку) и не перевешивает сам текст (жалоба 2026-08-07 на
        // кнопку-таблетку). Стиль — в quasar-canon.css.
        class: 'q-notification__cta-btn',
        handler: action.handler,
      }
    : null;

  const dismissAction =
    ctaAction && options?.dismissText
      ? {
          label: options.dismissText,
          size: 'sm',
          flat: true,
          class: 'q-notification__dismiss-btn',
          handler: (): void => {
            /* dismiss */
          },
        }
      : null;

  Notify.create({
    message,
    caption: options?.caption,
    type: 'positive',
    icon: 'check_circle',
    position: POSITION,
    timeout: TIMEOUT_INFO,
    // При наличии CTA-действия переносим его на отдельную строку под
    // текстом (Quasar multiLine складывает контент и actions в колонку) —
    // без action остаётся привычная компактная одна строка.
    multiLine: Boolean(ctaAction),
    classes: ctaAction ? 'q-notification--cta' : undefined,
    actions: ctaAction
      ? [ctaAction, ...(dismissAction ? [dismissAction] : []), CLOSE_ACTION]
      : [CLOSE_ACTION],
  });
}

export function FailAlert(error: unknown, text?: string): void {
  let message = extractGraphQLErrorMessages(error);
  message = message.replace('assertion failure with message: ', '');

  // Полный технический текст ошибки — в консоль для разработчиков. Пользователю
  // ниже показываем очищенную версию, но сырой ассерт цепи остаётся доступен
  // здесь (и в логах контроллера).
  // eslint-disable-next-line no-console
  console.error('[FailAlert]', message, error);

  // Суммы из ошибок цепи приходят «сырыми» (precision=4: "100.0000 RUB").
  // Приводим к виду «2 знака» через единый форматтер — единая точка для
  // всех тостов ошибок (см. formatAssetsInText).
  message = formatAssetsInText(message);
  // Снимаем технические детали ассертов контрактов (scope-префикс вида
  // `walletop TRANSFER:` и служебные имена кошельков `w.wal.share`), чтобы
  // пользователь видел «Недостаточно средств на кошельке», а не внутреннюю
  // механику. Единая точка очистки для всех тостов ошибок.
  message = sanitizeBlockchainError(message);

  Notify.create({
    message: text ? `${text}: ${message}` : message,
    type: 'negative',
    icon: 'error',
    position: POSITION,
    timeout: TIMEOUT_ERROR,
    actions: [CLOSE_ACTION],
  });
}

export function NotifyAlert(
  title: string,
  body?: string,
  avatar?: string,
  /** Действие тоста (например «Открыть» с переходом к источнику уведомления). */
  action?: { label: string; handler: () => void },
): void {
  Notify.create({
    message: title,
    caption: body,
    avatar,
    // Без avatar — нейтральная иконка-колокольчик; это in-app уведомление.
    icon: avatar ? undefined : 'notifications',
    position: POSITION,
    timeout: TIMEOUT_INFO + 3000,
    actions: action
      ? [{ label: action.label, color: 'white', noDismiss: false, handler: action.handler }, CLOSE_ACTION]
      : [CLOSE_ACTION],
  });
}

// Тост потери связи при переходе: кусок кода страницы не загрузился. Без
// действия — короткое «пробуем ещё раз» (роутер повторяет переход сам), с
// действием — висит до решения пользователя. `group` не даёт стопке одинаковых
// тостов расти при серии провалов.
export function ConnectionLostAlert(onRetry?: () => void): void {
  Notify.create({
    message: t('api.alerts.connectionLostTitle'),
    caption: onRetry
      ? t('api.alerts.connectionLostCaptionRetry')
      : t('api.alerts.connectionLostCaptionAuto'),
    type: 'warning',
    icon: 'wifi_off',
    position: POSITION,
    timeout: onRetry ? 0 : TIMEOUT_INFO + 3000,
    group: 'connection-lost',
    actions: onRetry
      ? [{ label: t('common.action.retry'), noDismiss: false, handler: onRetry }, CLOSE_ACTION]
      : [CLOSE_ACTION],
  });
}

/** Текст тоста обновления: ядро — по умолчанию, приложение каталога — свой. */
export interface UpdateAlertText {
  title?: string;
  caption?: string;
  /** Один тост на источник: повторный сигнал о той же версии не множит тосты. */
  group?: string;
}

// Тост обновления — один вид для ядра и приложений каталога (слово владельца
// 02.12.2026): меняется только текст, вид правится здесь. Правый нижний угол
// (там же, где все тосты), timeout 0 (тост закрывает только пользователь): он сам
// решает «Обновить»/«Позже». Возвращает закрытие тоста.
export function UpdateAlert(onApply: () => void, onDismiss?: () => void, text: UpdateAlertText = {}): () => void {
  return Notify.create({
    message: text.title ?? t('api.alerts.updateAvailableTitle'),
    caption: text.caption ?? t('api.alerts.updateAvailableCaption'),
    type: 'info',
    icon: 'update',
    position: POSITION,
    timeout: 0,
    group: text.group ?? false,
    multiLine: true,
    classes: 'q-notification--app-update',
    actions: [
      { label: t('api.alerts.updateApplyAction'), noDismiss: true, handler: onApply },
      { label: t('api.alerts.updateDismissAction'), flat: true, size: 'sm', handler: (): void => { onDismiss?.(); } },
      // Крестик закрытия — позиционируется в правый верхний угол тоста (CSS .app-update__close)
      { icon: 'close', flat: true, round: true, size: 'sm', class: 'app-update__close', handler: (): void => { onDismiss?.(); } },
    ],
  });
}
