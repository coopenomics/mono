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

/** Расширения, снятые из ядра, и их наследники. */
const HEIRS: Record<string, string> = {
  chatcoop: '@voskhod/chatcoop',
  robot: '@voskhod/autoboard',
  trustee: '@voskhod/ku',
  cardcoop: '@voskhod/cardcoop',
  market: '@voskhod/marketplace',
  edubridge: '@voskhod/edubridge',
  capital: '@voskhod/capital',
  sberkassa: '@voskhod/sberkassa',
};

describe('перенос данных снят из ядра (задача 12)', () => {
  it('[apps.legacy.removed.break.01] break: в каталоге портов ядра из портов legacyData.* оставлен только legacyData.capital', () => {
    expect(Object.keys(REMOTE_PORTS).filter((port) => port.startsWith('legacyData.'))).toEqual(['legacyData.capital']);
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

describe('таблицы снятых расширений удаляются миграцией ядра (задача 12, шаг 5)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { REMOVED_EXTENSION_TABLES } = require('~/infrastructure/database/migrations/1796558150049-drop-removed-extension-tables') as {
    REMOVED_EXTENSION_TABLES: readonly string[];
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { join } = require('node:path') as typeof import('node:path');

  it('[apps.legacy.tables-dropped.happy.01] перечень — 57 таблиц пяти снятых расширений, без повторов', () => {
    expect(REMOVED_EXTENSION_TABLES).toHaveLength(57);
    expect(new Set(REMOVED_EXTENSION_TABLES).size).toBe(57);
  });

  it('[apps.legacy.tables-dropped.break.01] ни одной таблицы ядра в перечне — миграция не удаляет рабочую таблицу', () => {
    const types = readFileSync(join(__dirname, '../../../src/infrastructure/database/kysely/database.types.ts'), 'utf8');
    const db = /export interface DB \{([\s\S]*?)\n\}/.exec(types)?.[1] ?? '';
    const coreTables = [...db.matchAll(/^\s+"?([a-z0-9_]+)"?:/gm)].map((m) => m[1]);
    expect(coreTables.length).toBeGreaterThan(50);
    expect(REMOVED_EXTENSION_TABLES.filter((t) => coreTables.includes(t))).toEqual([]);
  });
});
