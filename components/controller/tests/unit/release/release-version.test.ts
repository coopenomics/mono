import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

/**
 * Номер выпуска платформы и журнал изменений (`scripts/lib/release-version.mjs`,
 * 06.12.2026, blago C28-1). Решение владельца: одна версия semver 3.x на все
 * пакеты и образы; две последние цифры выбирает скрипт, первую — только слово
 * владельца. Календарный номер шёл по semver в обратном порядке (находка Б4
 * аудита приложений каталога).
 */
const MODULE = join(resolve(__dirname, '../../../../..'), 'scripts', 'lib', 'release-version.mjs');

/** Функция модуля, вызванная отдельным процессом (модуль ESM). */
function call<T>(fn: string, ...args: unknown[]): T {
  const code = `import * as m from ${JSON.stringify(MODULE)}; console.log(JSON.stringify(m.${fn}(...${JSON.stringify(args)})));`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout) as T;
}

type Version = { major: number; minor: number; patch: number } | null;

const next = (tags: string[], subjects: string[], major = false, minor = false): string =>
  call<string>('nextReleaseVersion', call<Version>('lastPlatformVersion', tags), subjects, { major, minor });

const FIX = '[487-61][@ant] fix: оркестратор собирает схему только при изменении — зачем: CPU';
const FEAT = '[C28-1][@ant] feat: номер выпуска 3.x — зачем: порядок версий';

describe('номер выпуска платформы', () => {
  it('[platform.release.version.happy.01] первый выпуск после календарных номеров — 3.0.0', () => {
    expect(next(['v2026.12.5-4', 'v2026.12.6'], [FIX, FEAT])).toBe('3.0.0');
  });

  it('[platform.release.version.happy.02] с прошлого выпуска есть feat — растёт только последняя цифра', () => {
    expect(next(['v2026.12.6', 'v3.0.0', 'v3.1.4'], [FIX, FEAT])).toBe('3.1.5');
  });

  it('[platform.release.version.side.03] средняя цифра растёт только по явному minor, последняя обнуляется', () => {
    expect(next(['v3.2.14'], [FIX], false, true)).toBe('3.3.0');
    expect(next(['v3.2.14'], [FEAT])).toBe('3.2.15');
  });

  it('[platform.release.version.happy.03] только исправления — растёт последняя цифра', () => {
    expect(next(['v3.1.4'], [FIX, '[a-1][@ant] docs: описание — зачем: читателю'])).toBe('3.1.5');
  });

  it('[platform.release.version.side.01] первая цифра растёт только по явному major', () => {
    expect(next(['v3.9.2'], [FEAT], true)).toBe('4.0.0');
    expect(next(['v3.9.2'], [FEAT])).toBe('3.9.3');
  });

  it('[platform.release.version.side.02] последний выпуск — по semver, а не по порядку тегов и не по календарному номеру', () => {
    expect(call<Version>('lastPlatformVersion', ['v3.10.0', 'v3.9.7', 'v2026.12.6', 'v3.2.0-dev.4', 'latest'])).toEqual({ major: 3, minor: 10, patch: 0 });
  });

  it('[platform.release.version.break.01] слияние и коммит выпуска с типом feat средней цифры не поднимают', () => {
    expect(next(['v3.1.0'], ["Merge pull request 'feat: x' (#348) from feat/x into dev", 'chore(release): publish', FIX])).toBe('3.1.1');
  });
});

describe('номер сборки dev', () => {
  it('[platform.release.dev.happy.01] сборка dev — следующий patch с суффиксом: младше следующего выпуска, старше текущего', () => {
    expect(call<string>('nextDevVersion', '3.1.0', '17')).toBe('3.1.1-dev.17');
  });

  it('[platform.release.dev.side.01] пока платформа на календарном номере — прежнее правило', () => {
    expect(call<string>('nextDevVersion', '2026.12.6', '17')).toBe('2026.12.6-dev.17');
  });
});

describe('журнал изменений выпуска', () => {
  const section = call<string>('changelogSection', '3.2.0', '06.12.2026', [
    FEAT,
    FIX,
    FIX,
    '[487-60][@ant] refactor: перенос данных снят из ядра — зачем: данные перенесены',
    '[a-1][@ant] docs: описание — зачем: читателю',
    '[a-2][@ant] config: порт — зачем: стенд',
    "Merge pull request 'x' (#1) from a into dev",
  ]);

  it('[platform.release.changelog.happy.01] разделы «Новое», «Исправления», «Переработка»; пункт — текст до «— зачем:» с прописной буквы и номером задачи', () => {
    expect(section).toContain('# v3.2.0 — 06.12.2026');
    expect(section).toContain('**Новое**\n\n- Номер выпуска 3.x (C28-1)');
    expect(section).toContain('**Исправления**\n\n- Оркестратор собирает схему только при изменении (487-61)');
    expect(section).toContain('**Переработка**\n\n- Перенос данных снят из ядра (487-60)');
    expect(section).not.toContain('зачем');
  });

  it('[platform.release.changelog.side.01] повтор коммита, docs, config и слияния в журнал не входят', () => {
    expect(section.match(/Оркестратор/g)).toHaveLength(1);
    expect(section).not.toContain('Описание');
    expect(section).not.toContain('Порт');
    expect(section).not.toContain('Merge');
  });

  it('[platform.release.changelog.side.02] выпуск без кода для пайщиков — раздел с пометкой о служебном выпуске', () => {
    expect(call<string>('changelogSection', '3.2.1', '07.12.2026', ['[a-1][@ant] docs: описание — зачем: читателю'])).toContain('Служебный выпуск');
  });
});

describe('прежняя нумерация v2.x — не выпуск платформы', () => {
  it('[platform.release.cut.break.02] теги v2.2.x от января 2025 и календарные — первый выпуск платформы 3.0.0', () => {
    const last = call<unknown>('lastPlatformVersion', ['v2.2.10', 'v2.2.9', 'v2026.12.6']);
    expect(last).toBeNull();
    expect(call<string>('nextReleaseVersion', last, ['[a-1][@ant] feat: новое — зачем: пайщику'])).toBe('3.0.0');
  });

  it('[platform.release.cut.side.02] после выпуска 3.0.0 прежние v2.x не мешают выбору номера', () => {
    expect(call<unknown>('lastPlatformVersion', ['v2.2.10', 'v3.0.0', 'v2026.12.6'])).toEqual({ major: 3, minor: 0, patch: 0 });
  });
});
