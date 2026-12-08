import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

/**
 * Выбор версии пакетов mono командой `app-kit sdk auto`
 * (`components/app-kit/scripts/sdk-version.mjs`, 05.12.2026, blago 487-58,
 * находка Б3 заключения аудита приложений каталога). До правки метки `dev` и
 * `latest` сравнивались по semver: выпуск mono с суффиксом (`2026.12.5-4`) по
 * semver младше промежуточной версии (`2026.12.5-dev.38`), и `auto` не выбирал
 * выпуск никогда. Теперь выбор — по времени публикации.
 */
const SDK_VERSION = join(resolve(__dirname, '../../../../app-kit'), 'scripts', 'sdk-version.mjs');

/** Функция модуля набора, вызванная отдельным процессом (модуль ESM). */
function pick(dev: string, latest: string, time?: Record<string, string>): string {
  const code = `import { pickSdkVersion } from ${JSON.stringify(SDK_VERSION)}; console.log(JSON.stringify(pickSdkVersion(${JSON.stringify(dev)}, ${JSON.stringify(latest)}, ${JSON.stringify(time ?? {})})));`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout);
}

const TIME = {
  '2026.12.5-dev.36': '2026-12-05T12:00:00.000Z',
  '2026.12.5-4': '2026-12-05T13:00:00.000Z',
  '2026.12.5-dev.38': '2026-12-05T18:50:00.000Z',
};

describe('app-kit sdk auto — выбор версии по времени публикации', () => {
  it('[apps.release.sdk-auto.happy.01] выпуск с суффиксом опубликован позже промежуточной версии — выбран выпуск', () => {
    expect(pick('2026.12.5-dev.36', '2026.12.5-4', TIME)).toBe('2026.12.5-4');
  });

  it('[apps.release.sdk-auto.happy.02] промежуточная версия опубликована позже выпуска — выбрана она', () => {
    expect(pick('2026.12.5-dev.38', '2026.12.5-4', TIME)).toBe('2026.12.5-dev.38');
  });

  it('[apps.release.sdk-auto.side.01] метки указывают на одну версию либо одной метки нет — выбрана существующая', () => {
    expect(pick('2026.12.5-4', '2026.12.5-4', TIME)).toBe('2026.12.5-4');
    expect(pick('', '2026.12.5-4', TIME)).toBe('2026.12.5-4');
    expect(pick('2026.12.5-dev.38', '', TIME)).toBe('2026.12.5-dev.38');
    expect(pick('', '')).toBe('');
  });

  it('[apps.release.sdk-auto.break.01] npm не ответил о времени публикации — выбран выпуск, а не промежуточная версия', () => {
    expect(pick('2026.12.5-dev.38', '2026.12.5-4')).toBe('2026.12.5-4');
    expect(pick('2026.12.5-dev.38', '2026.12.5-4', { '2026.12.5-dev.38': TIME['2026.12.5-dev.38'] })).toBe('2026.12.5-4');
  });
});

/** Функция модуля набора с аргументами-данными (модуль ESM, отдельный процесс). */
function callModule<T>(body: string): T {
  const code = `import * as m from ${JSON.stringify(SDK_VERSION)}; ${body}`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout) as T;
}

const IS_MONO = `(n) => n.startsWith('@coopenomics/extension') || n === 'cooptypes'`;

describe('app-kit sdk — точные версии соседей пакетов mono (Б20)', () => {
  it('[apps.release.sdk-peers.happy.01] extension-kit требует docs-templates 1.6.17 — приложение с 1.6.16 получает 1.6.17', () => {
    const result = callModule<{ pkg: Record<string, Record<string, string>>; changed: string[] }>(`
      const pins = m.pinnedPeers([{ '@coopenomics/docs-templates': '1.6.17', '@nestjs/common': '^10.4.0', cooptypes: '3.0.0' }], ${IS_MONO});
      const pkg = { dependencies: { '@coopenomics/docs-templates': '1.6.16', '@coopenomics/extension-kit': '3.0.0' } };
      const changed = m.applyPinnedPeers(pkg, pins);
      console.log(JSON.stringify({ pkg, changed }));`);
    expect(result.pkg.dependencies['@coopenomics/docs-templates']).toBe('1.6.17');
    expect(result.changed).toEqual(['@coopenomics/docs-templates → 1.6.17']);
  });

  it('[apps.release.sdk-peers.side.01] диапазон и пакеты mono не закрепляются; пакет, которого у части нет, не добавляется', () => {
    const result = callModule<{ pins: Record<string, string>; pkg: Record<string, Record<string, string>> }>(`
      const pins = m.pinnedPeers([{ '@nestjs/common': '^10.4.0', cooptypes: '3.0.0', '@coopenomics/docs-factory': '1.6.17' }], ${IS_MONO});
      const pkg = { dependencies: { '@nestjs/common': '10.4.22' } };
      m.applyPinnedPeers(pkg, pins);
      console.log(JSON.stringify({ pins, pkg }));`);
    expect(result.pins).toEqual({ '@coopenomics/docs-factory': '1.6.17' });
    expect(result.pkg).toEqual({ dependencies: { '@nestjs/common': '10.4.22' } });
  });

  it('[apps.release.sdk-peers.break.01] два пакета mono требуют разные точные версии одного соседа — отказ с причиной', () => {
    expect(() =>
      callModule(`m.pinnedPeers([{ '@coopenomics/docs-templates': '1.6.17' }, { '@coopenomics/docs-templates': '1.6.16' }], ${IS_MONO}); console.log('null');`),
    ).toThrow(/разных версий: 1\.6\.17 и 1\.6\.16/);
  });
});

describe('app-kit sdk: своя версия у каждого пакета mono (487-69)', () => {
  const PUBLISHED = ['3.0.0', '3.0.1-dev.5', '3.1.0', '3.1.1-dev.2', '3.2.0'];

  it('[apps.release.sdk-per-package.happy.01] пакет менялся в выпуске — берётся версия этого выпуска', () => {
    expect(callModule(`console.log(JSON.stringify(m.versionUpTo(${JSON.stringify(PUBLISHED)}, '3.1.0')))`)).toBe('3.1.0');
  });

  it('[apps.release.sdk-per-package.side.01] пакет не менялся с прошлых выпусков — берётся его последняя версия не старше выпуска', () => {
    expect(callModule(`console.log(JSON.stringify(m.versionUpTo(['3.0.0'], '3.2.0')))`)).toBe('3.0.0');
  });

  it('[apps.release.sdk-per-package.side.02] выпуск не берёт промежуточных сборок; промежуточная сборка берёт и выпуски, и сборки', () => {
    expect(callModule(`console.log(JSON.stringify(m.versionUpTo(['3.0.0', '3.0.1-dev.9'], '3.1.0')))`)).toBe('3.0.0');
    expect(callModule(`console.log(JSON.stringify(m.versionUpTo(${JSON.stringify(PUBLISHED)}, '3.1.1-dev.9')))`)).toBe('3.1.1-dev.2');
  });

  it('[apps.release.sdk-per-package.break.01] у пакета нет версии не старше выпуска — пустой ответ, команда отказывает', () => {
    expect(callModule(`console.log(JSON.stringify(m.versionUpTo(['3.2.0'], '3.1.0')))`)).toBe('');
  });

  it('[apps.release.sdk-per-package.side.03] сравнение semver: выпуск старше своей сборки, номер сборки — числом', () => {
    expect(callModule(`console.log(JSON.stringify([m.compareVersions('3.1.0', '3.1.0-dev.5'), m.compareVersions('3.1.1-dev.10', '3.1.1-dev.9'), m.maxVersion(['', '3.0.0', '3.1.0', '3.0.9'])]))`)).toEqual([1, 1, '3.1.0']);
  });
});
