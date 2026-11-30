/**
 * Набор интерфейса «Цифрового Кооператива» (487-38): канон вёрстки стола и
 * приложений каталога в одном пакете.
 *
 * Обёртки над Quasar (`base`), шапка и вкладки страницы (`layout`) и общие
 * помощники (`lib`). Стили канона — `@coopenomics/ui-kit/css/tokens.css`,
 * `components.css`, `quasar-canon.css`; подключает их приложение.
 * Оболочка стола (меню, шапка приложения, экран входа) в набор не входит:
 * приложение в рамке её не рисует.
 */
export * from './base';
export * from './layout';
export { useFirstLoad } from './lib/useFirstLoad';
export { useTabsScroll } from './lib/useTabsScroll';
export { avatarInitials, generateInitials, type AvatarInitials } from './lib/initials';
