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
