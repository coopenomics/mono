import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Срочное исправление продакшна командами `app-kit hotfix` и
 * `app-kit hotfix-production` (06.12.2026, blago 487-58, находка П12 аудита
 * приложений каталога, слово владельца). Тест — на настоящих репозиториях git
 * во временной папке: сервер — голый репозиторий, издатель — рабочая копия.
 */
const APP_KIT = join(resolve(__dirname, '../../../../app-kit'), 'bin', 'app-kit.mjs');

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.org',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.org',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  APP_RELEASE_GATE: 'off',
};

function git(args: string[], cwd: string): string {
  const r = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}${r.stdout}`);
  return r.stdout.trim();
}

const kit = (args: string[], cwd: string) => spawnSync(process.execPath, [APP_KIT, ...args], { cwd, env: ENV, encoding: 'utf8' });

function writePkg(work: string, version: string) {
  writeFileSync(join(work, 'package.json'), `${JSON.stringify({ name: '@test/app', version }, null, 2)}\n`);
}

function commit(work: string, file: string, text: string, message: string): string {
  writeFileSync(join(work, file), text);
  git(['add', file], work);
  git(['commit', '-q', '-m', message], work);
  return git(['rev-parse', 'HEAD'], work);
}

/**
 * Продакшн (main) и testnet на выпуске 0.1.0; в dev после него — функция,
 * выпуск 0.1.1 (testnet), исправление. Издатель стоит на своей ветке feature.
 */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'app-kit-hotfix-'));
  const server = join(dir, 'server.git');
  const work = join(dir, 'work');
  git(['init', '-q', '--bare', '-b', 'dev', server], dir);
  git(['init', '-q', '-b', 'dev', work], dir);
  git(['remote', 'add', 'origin', server], work);
  writePkg(work, '0.1.0');
  git(['add', 'package.json'], work);
  commit(work, 'app.txt', 'v1\n', 'init');
  git(['tag', '-a', 'v0.1.0', '-m', '0.1.0'], work);
  git(['push', '-q', 'origin', 'dev', 'v0.1.0', 'dev:main'], work);
  commit(work, 'feature.txt', 'новая функция\n', 'feat: функция');
  writePkg(work, '0.1.1');
  git(['commit', '-q', '-am', 'release: v0.1.1'], work);
  git(['tag', '-a', 'v0.1.1', '-m', '0.1.1'], work);
  const fix = commit(work, 'app.txt', 'v1 исправлено\n', 'fix: исправление');
  git(['push', '-q', 'origin', 'dev', 'v0.1.1', 'v0.1.1^{commit}:refs/heads/testnet'], work);
  git(['checkout', '-q', '-b', 'feature'], work);
  return { dir, server, work, fix };
}

const show = (server: string, ref: string, file: string) => git(['show', `${ref}:${file}`], server);

describe('app-kit hotfix — срочное исправление продакшна (П12)', () => {
  it('[apps.release.hotfix.happy.01] hotfix: ветка от main с одним исправлением, номер больше всех тегов; testnet не тронута; издатель на своей ветке', () => {
    const { dir, server, work, fix } = setup();
    try {
      const testnetBefore = git(['rev-parse', 'testnet'], server);
      const r = kit(['hotfix', fix.slice(0, 9)], work);
      expect(r.status).toBe(0);
      expect(git(['tag', '--list', 'v0.1.2'], server)).toBe('v0.1.2');
      expect(show(server, 'hotfix/v0.1.2', 'app.txt')).toBe('v1 исправлено');
      expect(JSON.parse(show(server, 'hotfix/v0.1.2', 'package.json')).version).toBe('0.1.2');
      // Функция из dev в исправление не попала.
      expect(spawnSync('git', ['cat-file', '-e', 'hotfix/v0.1.2:feature.txt'], { cwd: server, env: ENV }).status).not.toBe(0);
      expect(git(['merge-base', '--is-ancestor', 'main', 'hotfix/v0.1.2'], server)).toBe('');
      expect(git(['rev-parse', 'testnet'], server)).toBe(testnetBefore);
      expect(git(['branch', '--show-current'], work)).toBe('feature');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[apps.release.hotfix.happy.02] hotfix-production: main на исправлении, исправление влито в dev с версией исправления, функция dev на месте, ветка исправления удалена', () => {
    const { dir, server, work, fix } = setup();
    try {
      expect(kit(['hotfix', fix], work).status).toBe(0);
      const r = kit(['hotfix-production'], work);
      expect(r.stderr).toContain('APP_RELEASE_GATE=off');
      expect(r.status).toBe(0);
      expect(git(['rev-parse', 'main'], server)).toBe(git(['rev-parse', 'v0.1.2^{commit}'], server));
      expect(git(['merge-base', '--is-ancestor', 'v0.1.2', 'dev'], server)).toBe('');
      expect(JSON.parse(show(server, 'dev', 'package.json')).version).toBe('0.1.2');
      expect(show(server, 'dev', 'feature.txt')).toBe('новая функция');
      expect(git(['branch', '--list', 'hotfix/*'], server)).toBe('');
      // Следующая перемотка testnet и main — вперёд: обе ветки — предки dev.
      expect(git(['merge-base', '--is-ancestor', 'main', 'dev'], server)).toBe('');
      expect(git(['merge-base', '--is-ancestor', 'testnet', 'dev'], server)).toBe('');
      expect(git(['branch', '--show-current'], work)).toBe('feature');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[apps.release.hotfix.break.01] коммит не переносится на main без конфликта — отказ; на сервере ни ветки, ни тега; издатель на своей ветке', () => {
    const { dir, server, work } = setup();
    try {
      git(['checkout', '-q', 'dev'], work);
      // Правка строки, которой в main нет: в main app.txt — «v1».
      const clash = commit(work, 'app.txt', 'v1 исправлено\nещё строка\n', 'fix: правка поверх исправления');
      git(['checkout', '-q', 'feature'], work);
      const r = kit(['hotfix', clash], work);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('не переносится на main без конфликта');
      expect(git(['branch', '--list', 'hotfix/*'], server)).toBe('');
      expect(git(['tag', '--list', 'v0.1.2'], server)).toBe('');
      expect(git(['branch', '--list', 'hotfix/*'], work)).toBe('');
      expect(git(['branch', '--show-current'], work)).toBe('feature');
      expect(existsSync(join(work, '.git', 'CHERRY_PICK_HEAD'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[apps.release.hotfix.side.01] в main записаны коммиты после ветки исправления — hotfix-production отказывает; main и dev не тронуты', () => {
    const { dir, server, work, fix } = setup();
    try {
      expect(kit(['hotfix', fix], work).status).toBe(0);
      // Другой выпуск в продакшн после ветки исправления.
      git(['fetch', '-q', 'origin'], work);
      git(['checkout', '-q', '-b', 'other', 'origin/main'], work);
      commit(work, 'other.txt', 'другое\n', 'fix: другое');
      git(['push', '-q', 'origin', 'other:main'], work);
      git(['checkout', '-q', 'feature'], work);
      const mainBefore = git(['rev-parse', 'main'], server);
      const devBefore = git(['rev-parse', 'dev'], server);
      const r = kit(['hotfix-production'], work);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('перемотка невозможна');
      expect(git(['rev-parse', 'main'], server)).toBe(mainBefore);
      expect(git(['rev-parse', 'dev'], server)).toBe(devBefore);
      expect(readFileSync(join(work, 'app.txt'), 'utf8')).toBe('v1 исправлено\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
