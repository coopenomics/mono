import { t, te } from 'src/shared/i18n';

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
 * Порт ядра стол узнаёт по тексту права в словаре `catalogApp.rights`: свой
 * список портов стол не ведёт, перечень один — `REMOTE_PORTS` контроллера и
 * право `memberTransact`. Тексты по каждому порту перечня и только по ним
 * требует гейт `pnpm check` (scripts/generate-capabilities.mjs); незнакомый
 * порт председатель видит с пометкой «Незнакомый порт».
 */
const isKnownPort = (port: string): boolean =>
  te(`catalogApp.rights.port.${port}`) && te(`catalogApp.rights.portText.${port}`);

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
