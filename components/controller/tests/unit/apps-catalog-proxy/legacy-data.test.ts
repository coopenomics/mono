/**
 * Перенос данных снятых расширений снят из ядра (06.12.2026, задача 12
 * заключения аудита приложений каталога).
 *
 * До 06.12.2026 ядро отдавало таблицы снятого расширения наследнику портом
 * `legacyData.<расширение>` (02.12.2026, 487-42). Сверка 06.12.2026 показала:
 * на всех активных узлах данные перенесены, число строк совпало. Порт снят;
 * приложение старой версии получает «порт неизвестен», и SDK считает, что
 * переносить нечего (`extension-sdk/src/database/legacy-import.ts`).
 * Связь «расширение → наследник» осталась отдельным перечнем — по нему ядро
 * отдаёт права стола и принимает объявления в реестрах.
 */
import { REMOTE_PORTS } from '~/extensions/apps-catalog-proxy/application/services/remote-ports.catalog';
import {
  HEIR_EXTENSIONS,
  heirExtensionOf,
} from '~/extensions/apps-catalog-proxy/application/services/heir-extensions.catalog';

/** Расширения, снятые из ядра, и их наследники на 06.12.2026. */
const HEIRS: Record<string, string> = {
  chatcoop: '@voskhod/chatcoop',
  robot: '@voskhod/autoboard',
  trustee: '@voskhod/ku',
  cardcoop: '@voskhod/cardcoop',
  market: '@voskhod/marketplace',
};

describe('перенос данных снят из ядра (задача 12)', () => {
  it('[apps.legacy.removed.break.01] break: в каталоге портов ядра нет ни одного порта legacyData.*', () => {
    expect(Object.keys(REMOTE_PORTS).filter((port) => port.startsWith('legacyData.'))).toEqual([]);
  });

  it('[apps.legacy.removed.happy.01] happy: у каждого снятого расширения назван наследник, и наследник указывает обратно на своё расширение', () => {
    expect(Object.fromEntries(Object.entries(HEIR_EXTENSIONS).map(([ext, d]) => [ext, d.heirs[0]]))).toEqual(HEIRS);
    for (const [ext, pkg] of Object.entries(HEIRS)) expect(heirExtensionOf(pkg)).toBe(ext);
  });

  it('[apps.legacy.removed.side.01] side: пакет назван наследником ровно одного расширения — права и реестры не делятся между расширениями', () => {
    const all = Object.values(HEIR_EXTENSIONS).flatMap((d) => d.heirs);
    expect(new Set(all).size).toBe(all.length);
  });

  it('[apps.legacy.removed.break.02] break: пакет вне перечня и имя свойства объекта — не наследник', () => {
    expect(heirExtensionOf('@voskhod/greetings')).toBeNull();
    expect(heirExtensionOf('constructor')).toBeNull();
    expect(heirExtensionOf('')).toBeNull();
  });
});
