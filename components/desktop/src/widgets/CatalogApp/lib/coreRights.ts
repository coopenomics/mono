import { t } from 'src/shared/i18n';

/**
 * Права ядра приложения каталога строками перечня: название права, что оно
 * даёт приложению, имя из манифеста. Один перечень на согласие председателя
 * при установке и на модерацию выпуска: оба читают права одними словами.
 */
export interface CoreRightLine {
  key: string;
  title: string;
  text: string;
  /** Имя порта — как в манифесте приложения; у строки действий цепи пусто. */
  code: string;
  /** Действия цепи `contract::action` одной строкой перечня: текст у них общий. */
  codes: string[];
  /** Порт вне перечня ядра: такой вызов ядро отклоняет. */
  unknown: boolean;
}

/**
 * Порты ядра, открытые приложениям каталога, — тот же перечень, что
 * `REMOTE_PORTS` контроллера, и право `memberTransact`. Расхождение ловит гейт
 * `pnpm check` (scripts/generate-capabilities.mjs): незнакомый столу порт
 * председатель увидел бы с пометкой «Незнакомый порт».
 */
const PORTS = [
  'document',
  'cooperativeVars',
  'accessToken',
  'account',
  'chain',
  'notification',
  'userDirectory',
  'liveFeed',
  // Темы шины событий узла: право читать поток событий, а не порт с методами.
  'events.chain',
  'events.core',
  // Данные встроенного расширения, снятого из ядра: переносит приложение-наследник.
  'legacyData.chatcoop',
  'legacyData.robot',
  'legacyData.trustee',
  'legacyData.cardcoop',
  'legacyData.market',
  // Ключи внешних служб контура: порт на каждую службу.
  'integration.matrix',
  'integration.livekit',
  'integration.openai',
  'integration.cardcoop_client',
  'integration.geocoder',
  // Комнаты проектов Благороста для «Стола связи».
  'capitalProjectRooms',
  // Публичные адреса узла для ссылок приложения.
  'node',
  // Реестр доверенностей и карточки участков ядра (487-43).
  'powersOfAttorney',
  'branchCard',
  // Установлено ли расширение кооператива (487-49).
  'extensionConfig',
  // Подпись транзакции с аккаунта пайщика командой моста transact (487-49).
  'memberTransact',
  // Ключ заверения кооператива и анкета пайщика — «Карта кооператора» (487-41).
  'coopCredential',
  'identity',
  // «Стол заказов» в своём контейнере (487-46): касса, кошельки, программы,
  // документы, участки, фото и свои настройки.
  'agreementCatalog',
  'branch',
  'cooperativeLogo',
  'council',
  'documentApproval',
  'documentData',
  'expenseChassis',
  'ledger2History',
  'organization',
  'paymentDesk',
  'paymentMethod',
  'coopAuthorities',
  'programAgreement',
  'sovietRobot',
  'userAvatar',
  'userCertificate',
  'userData',
  'userWallet',
  'verification',
  'fileStorage',
  'extensionRow',
] as const;
type KnownPort = (typeof PORTS)[number];

const isKnownPort = (port: string): port is KnownPort => (PORTS as readonly string[]).includes(port);

/**
 * Перечень прав: сначала порты, затем одна строка со всеми действиями цепи —
 * текст у действий общий, и строка на каждое действие повторяла бы его.
 */
export function coreRightLines(ports: string[], chainActions: string[]): CoreRightLine[] {
  const portLines = ports.map((port) => {
    const known = isKnownPort(port);
    return {
      key: `port:${port}`,
      title: known ? t(`catalogApp.rights.port.${port}`) : port,
      text: known ? t(`catalogApp.rights.portText.${port}`) : t('catalogApp.rights.unknownText'),
      code: port,
      codes: [],
      unknown: !known,
    };
  });
  if (!chainActions.length) return portLines;
  const actionsLine = {
    key: 'actions',
    title: t('catalogApp.rights.chainAction'),
    text: t('catalogApp.rights.chainActionText'),
    code: '',
    codes: chainActions,
    unknown: false,
  };
  return [...portLines, actionsLine];
}
