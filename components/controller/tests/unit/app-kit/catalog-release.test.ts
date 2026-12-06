import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Выпуск приложения в каталог (`app-kit/scripts/catalog-release.sh`,
 * 06.12.2026, blago 487-58, находки Б9 и Б10 аудита приложений каталога).
 *
 * Б10: скрипт писал поля выпуска в package.json рабочей копии; теперь файл
 * возвращается при любом выходе. Б9: образ версии, который каталог уже хранит,
 * повтор выпуска не собирает и не отправляет.
 *
 * Скрипт запускается целиком; docker, npm и curl подставные — пишут свои
 * вызовы в журнал и отвечают как каталог.
 */
const SCRIPT = join(resolve(__dirname, '../../../../app-kit'), 'scripts', 'catalog-release.sh');

const PACKAGE = {
  name: '@test/app',
  version: '0.3.1',
  description: 'Тестовое приложение',
  coopenomics: { title: 'Тест', backend: { image: 'catalog.example.org/test/app:0.3.0' } },
};

/** Подставные команды: журнал вызовов и ответы каталога. */
function shims(bin: string, log: string, imageInCatalog: boolean) {
  const write = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${log}\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  write(
    'docker',
    `for a in "$@"; do
  case "$a" in
    manifest) ${imageInCatalog ? 'exit 0' : 'echo "manifest unknown" >&2; exit 1'} ;;
    push) echo "digest: sha256:$(printf '%064d' 1)"; exit 0 ;;
    context) exit 0 ;;
  esac
done
exit 0`,
  );
  write('npm', 'echo "409 Conflict: cannot publish over"; exit 1');
  write('curl', `printf '{"code":"RELEASE_CONFLICT"}\\n409'`);
}

function setup(imageInCatalog: boolean, { withCatalogMd = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-release-'));
  const app = join(dir, 'app');
  const bin = join(dir, 'bin');
  mkdirSync(app);
  mkdirSync(bin);
  const original = `${JSON.stringify(PACKAGE, null, 2)}\n`;
  writeFileSync(join(app, 'package.json'), original);
  if (withCatalogMd) writeFileSync(join(app, 'CATALOG.md'), '# Тест\n');
  const log = join(dir, 'calls.log');
  writeFileSync(log, '');
  shims(bin, log, imageInCatalog);
  return { dir, app, log, original };
}

function release(app: string, dir: string) {
  return spawnSync('bash', [SCRIPT], {
    cwd: app,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
      CATALOG_URL: 'https://catalog.example.org',
      CATALOG_PUBLISHER_TOKEN: 'cpt_test',
      SKIP_SCHEMA_CHECK: '1',
      RELEASE_BRIEF: 'тест',
    },
  });
}

describe('catalog-release.sh — повтор выпуска и рабочая копия', () => {
  it('[apps.release.retry.happy.01] образ версии уже в каталоге — повтор без сборки и отправки образа, выпуск завершён', () => {
    const { dir, app, log } = setup(true);
    try {
      const r = release(app, dir);
      expect(r.status).toBe(0);
      const calls = readFileSync(log, 'utf8');
      expect(calls).toMatch(/docker .*manifest inspect catalog\.example\.org\/test\/app:0\.3\.1/);
      expect(calls).toMatch(/docker .*pull/);
      expect(calls).not.toMatch(/docker build/);
      expect(calls).not.toMatch(/docker .*push/);
      expect(r.stderr).toContain('уже в каталоге');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[apps.release.retry.side.01] образа версии в каталоге нет — сборка и отправка, как при первом выпуске', () => {
    const { dir, app, log } = setup(false);
    try {
      mkdirSync(join(app, 'backend'));
      writeFileSync(join(app, 'backend', 'Dockerfile'), 'FROM scratch\n');
      const r = release(app, dir);
      expect(r.status).toBe(0);
      const calls = readFileSync(log, 'utf8');
      expect(calls).toMatch(/docker build .*-t catalog\.example\.org\/test\/app:0\.3\.1/);
      expect(calls).toMatch(/docker .*push catalog\.example\.org\/test\/app:0\.3\.1/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[apps.release.worktree.happy.01] после выпуска package.json рабочей копии совпадает с исходным байт в байт', () => {
    const { dir, app, original } = setup(true);
    try {
      expect(release(app, dir).status).toBe(0);
      expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(original);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[apps.release.worktree.break.01] выпуск отказал после записи полей выпуска — package.json рабочей копии возвращён', () => {
    const { dir, app, original } = setup(true);
    try {
      // Описатель без рамки: отказ после того, как скрипт дописал files в package.json.
      writeFileSync(join(app, 'install.js'), '// без рамки\n');
      const r = release(app, dir);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('frontend FAILED');
      expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(original);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
