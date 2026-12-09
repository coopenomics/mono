/**
 * Набор интерфейса «Цифрового Кооператива» (487-38): канон вёрстки стола и
 * приложений каталога в одном пакете.
 *
 * Обёртки над Quasar (`base`), шапка и вкладки страницы (`layout`), смысловые
 * блоки (`domain`: строка данных, правая панель, подсказка, подтверждение) и
 * общие помощники (`lib`), включая клиент моста рамки приложения. Стили канона — `@coopenomics/ui-kit/css/tokens.css`,
 * `components.css`, `quasar-canon.css`; подключает их приложение.
 * Оболочка стола (меню, шапка приложения, экран входа) в набор не входит:
 * приложение в рамке её не рисует.
 */
export * from './base';
export * from './layout';
export * from './domain';
export { useFirstLoad } from './lib/useFirstLoad';
export {
  PAGE_LOADING_CLASS,
  PAGE_LOADING_DELAY_MS,
  delegatePageLoading,
  pageLoadingVisible,
  startPageLoading,
  trackPageLoading,
} from './lib/pageLoading';
export { lazyPage } from './lib/lazyPage';
export { useTabsScroll } from './lib/useTabsScroll';
export { usePageActive } from './lib/usePageActive';
export { currencySign, formatMoney, type FormatMoneyOptions } from './lib/formatMoney';
export { avatarInitials, generateInitials, type AvatarInitials } from './lib/initials';
export { useConfirm, useConfirmState, type ConfirmOptions } from './lib/useConfirm';
export { useDismissibleBanner } from './lib/useDismissibleBanner';
export {
  FrameBridge,
  installFrameClipboard,
  installFrameBackdrop,
  installFramePageLoading,
  FrameRequestError,
  DECLINED_BY_MEMBER,
  isDeclinedByMember,
  applyFrameTheme,
  frameScrollElement,
  installFullFrame,
  isFrameLayout,
  placeFramePage,
  type FrameLayout,
  type FrameAction,
  type FrameActionVariant,
  type FrameActionMenuItem,
  type FrameActionPress,
  type FrameCooperative,
  type FrameInit,
  type FrameRoute,
} from './lib/frameBridge';
