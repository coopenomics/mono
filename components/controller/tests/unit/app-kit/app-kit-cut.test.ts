import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * `app-kit cut` отправляет ветку dev и тег выпуска атомарно (06.12.2026,
 * blago 487-58, находка Б11 аудита приложений каталога). Робот «Пакеты mono»
 * раз в час пишет в ту же ветку dev; без --atomic сервер отклонял ветку, но
 * принимал тег, и тег оставался вне ветки. Тест — на настоящих репозиториях
 * git во временной папке: сервер отклоняет запись в dev по крючку pre-receive.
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
};

function run(cmd: string, args: string[], cwd: string) {
  return spawnSync(cmd, args, { cwd, env: ENV, encoding: 'utf8' });
}

function sh(args: string[], cwd: string): string {
  const r = run('git', args, cwd);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/**
 * Сервер (голый репозиторий) и рабочая копия издателя на ветке dev с версией
 * 0.1.0. Крючок отказа подключается после первой записи dev: первые N записей
 * в dev он отклоняет — так выглядит робот, записавший dev раньше издателя.
 */
function setupWithBaseline(rejectDevPushes: number) {
  const dir = mkdtempSync(join(tmpdir(), 'app-kit-cut-'));
  const server = join(dir, 'server.git');
  const work = join(dir, 'work');
  sh(['init', '-q', '--bare', '-b', 'dev', server], dir);
  sh(['init', '-q', '-b', 'dev', work], dir);
  writeFileSync(join(work, 'package.json'), `${JSON.stringify({ name: '@test/app', version: '0.1.0' }, null, 2)}\n`);
  sh(['add', 'package.json'], work);
  sh(['commit', '-q', '-m', 'init'], work);
  sh(['remote', 'add', 'origin', server], work);
  sh(['push', '-q', '-u', 'origin', 'dev'], work);
  const counter = join(dir, 'rejected');
  writeFileSync(counter, '0');
  const hook = join(server, 'hooks', 'pre-receive');
  writeFileSync(
    hook,
    `#!/bin/sh
while read old new ref; do
  if [ "$ref" = "refs/heads/dev" ]; then
    n=$(cat ${counter})
    if [ "$n" -lt ${rejectDevPushes} ]; then
      echo $((n + 1)) > ${counter}
      echo "dev изменён роботом" >&2
      exit 1
    fi
  fi
done
exit 0
`,
  );
  chmodSync(hook, 0o755);
  return { dir, server, work };
}

const cut = (work: string) => run(process.execPath, [APP_KIT, 'cut'], work);
const serverTags = (server: string) => sh(['tag', '--list'], server);

describe('app-kit cut — ветка и тег выпуска атомарно (Б11)', () => {
  it('[apps.release.cut.happy.01] сервер принял выпуск с первой попытки — тег и коммит выпуска на dev сервера', () => {
    const { dir, server, work } = setupWithBaseline(0);
    try {
      const r = cut(work);
      expect(r.status).toBe(0);
      expect(serverTags(server)).toBe('v0.1.1');
      expect(sh(['log', '-1', '--format=%s', 'dev'], server)).toBe('release: v0.1.1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[apps.release.cut.side.01] сервер отклонил dev один раз — тег на сервер не попал; повтор выпускает тот же номер', () => {
    const { dir, server, work } = setupWithBaseline(1);
    try {
      const r = cut(work);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('повтор выпуска (1 из 3)');
      expect(serverTags(server)).toBe('v0.1.1');
      expect(sh(['merge-base', '--is-ancestor', 'v0.1.1', 'dev'], server)).toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[apps.release.cut.break.01] сервер отклоняет dev каждый раз — отказ; на сервере ни тега, ни коммита выпуска; рабочая копия без коммита и тега выпуска', () => {
    const { dir, server, work } = setupWithBaseline(10);
    try {
      const r = cut(work);
      expect(r.status).not.toBe(0);
      expect(serverTags(server)).toBe('');
      expect(sh(['log', '-1', '--format=%s', 'dev'], server)).toBe('init');
      expect(sh(['tag', '--list'], work)).toBe('');
      expect(sh(['log', '-1', '--format=%s'], work)).toBe('init');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
