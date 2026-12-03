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
  /** Имя порта либо действие цепи `contract::action` — как в манифесте приложения. */
  code: string;
  /** Порт вне перечня ядра: такой вызов ядро отклоняет. */
  unknown: boolean;
}

/** Порты ядра, открытые приложениям каталога. */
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
  'legacyData.cardcoop',
  // Ключи внешних служб контура: порт на каждую службу.
  'integration.matrix',
  'integration.livekit',
  'integration.openai',
  'integration.cardcoop_client',
  // Комнаты проектов Благороста для «Стола связи».
  'capitalProjectRooms',
  // Публичные адреса узла для ссылок приложения.
  'node',
  // Установлено ли расширение кооператива (487-49).
  'extensionConfig',
  // Подпись транзакции с аккаунта пайщика командой моста transact (487-49).
  'memberTransact',
  // Ключ заверения кооператива и анкета пайщика — «Карта кооператора» (487-41).
  'coopCredential',
  'identity',
] as const;
type KnownPort = (typeof PORTS)[number];

const isKnownPort = (port: string): port is KnownPort => (PORTS as readonly string[]).includes(port);

/** Перечень прав: сначала порты, затем действия цепи. */
export function coreRightLines(ports: string[], chainActions: string[]): CoreRightLine[] {
  const portLines = ports.map((port) => {
    const known = isKnownPort(port);
    return {
      key: `port:${port}`,
      title: known ? t(`catalogApp.rights.port.${port}`) : port,
      text: known ? t(`catalogApp.rights.portText.${port}`) : t('catalogApp.rights.unknownText'),
      code: port,
      unknown: !known,
    };
  });
  const actionLines = chainActions.map((action) => ({
    key: `action:${action}`,
    title: t('catalogApp.rights.chainAction'),
    text: t('catalogApp.rights.chainActionText'),
    code: action,
    unknown: false,
  }));
  return [...portLines, ...actionLines];
}
