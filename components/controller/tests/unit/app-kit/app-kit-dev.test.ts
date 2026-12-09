import { spawn, spawnSync } from 'node:child_process';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Режим разработки приложения каталога — `app-kit dev`
 * (`components/app-kit/scripts/dev-mode.mjs`, решение владельца 04.12.2026):
 * команда собирает запрос к ядру стенда из папки приложения, держит
 * подключение и по Ctrl+C возвращает стенд к выпуску.
 */
const KIT = resolve(__dirname, '../../../../app-kit');
const CLI = join(KIT, 'bin', 'app-kit.mjs');
const DEV_MODE = join(KIT, 'scripts', 'dev-mode.mjs');

let app: string;

function write(file: string, text: string): void {
  const path = join(app, file);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

function manifest(coopenomics: Record<string, unknown>): void {
  write('package.json', JSON.stringify({ name: '@voskhod/demo', version: '0.1.0', coopenomics }, null, 2));
}

/** План подключения: функция модуля набора, вызванная отдельным процессом (модуль ESM). */
function plan(): { status: number | null; out: string; plan?: any } {
  const code = `import { devPlan } from ${JSON.stringify(DEV_MODE)}; try { console.log(JSON.stringify(devPlan(${JSON.stringify(app)}, { user: '1000:1000' }))); } catch (e) { console.error(e.message); process.exit(1); }`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  return { status: run.status, out: `${run.stdout}${run.stderr}`, plan: run.status === 0 ? JSON.parse(run.stdout) : undefined };
}

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), 'app-kit-dev-'));
});

afterEach(() => rmSync(app, { recursive: true, force: true }));

describe('app-kit dev — план подключения из исходников', () => {
  it('[apps.dev-mode.app-kit.happy.01] бэкенд без своей команды — компилятор в режиме наблюдения, образ из Dockerfile; фронт Vite — dev-сервер', () => {
    manifest({ backend: { subgraphPort: 3015 }, frontend: { dist: 'frontend/dist', workspace: { name: 'demo' } }, ports: ['document'] });
    write('backend/package.json', JSON.stringify({ scripts: { build: 'tsc -p tsconfig.build.json', start: 'node dist/main.js' } }));
    write('backend/tsconfig.build.json', '{}');
    write('backend/Dockerfile', '# образ\nFROM --platform=linux/amd64 node:22-slim AS builder\nFROM node:22-slim\n');
    mkdirSync(join(app, 'backend', 'node_modules'));
    write('frontend/node_modules/vite/package.json', '{}');
    const { status, plan: p } = plan();
    expect(status).toBe(0);
    expect(p.packageId).toBe('@voskhod/demo');
    expect(p.body.backend).toMatchObject({ sourceDir: join(app, 'backend'), image: 'node:22-slim', user: '1000:1000' });
    expect(p.body.backend.command[2]).toContain('tsc -p tsconfig.build.json --watch');
    expect(p.body.backend.command[2]).toContain('node --watch-path=dist dist/main.js');
    expect(p.body.frontend).toMatchObject({ sourceDir: join(app, 'frontend'), image: 'node:22-slim' });
    expect(p.body.descriptor).toMatchObject({ coopenomicsFrontend: 'frame', entry: 'index.html', workspace: { name: 'demo' } });
    expect(p.body.coopenomics.ports).toEqual(['document']);
  });

  it('[apps.dev-mode.app-kit.side.01] своя команда наблюдения и одностраничный фронт — команда из package.json, страница в описателе', () => {
    manifest({ backend: { subgraphPort: 3011 }, frontend: { frame: 'frontend/frame.html' } });
    write('backend/package.json', JSON.stringify({ scripts: { dev: 'ts-node-dev --respawn src/main.ts' } }));
    write('backend/Dockerfile', 'FROM node:20-alpine AS builder\n');
    mkdirSync(join(app, 'backend', 'node_modules'));
    write('frontend/frame.html', '<h1>демо</h1>');
    const { plan: p } = plan();
    expect(p.body.backend.command).toEqual(['npm', 'run', 'dev']);
    expect(p.body.backend.image).toBe('node:20-alpine');
    expect(p.body.frontend).toBeUndefined();
    expect(p.body.descriptor.html).toBe('<h1>демо</h1>');
  });

  it('[apps.dev-mode.app-kit.break.01] зависимости не установлены либо подключать нечего — отказ с подсказкой', () => {
    manifest({ backend: { subgraphPort: 3011 } });
    write('backend/package.json', '{}');
    expect(plan()).toMatchObject({ status: 1, out: expect.stringContaining('установите зависимости бэкенда') });
    manifest({});
    expect(plan()).toMatchObject({ status: 1, out: expect.stringContaining('подключать нечего') });
    write('package.json', JSON.stringify({ name: 'demo', coopenomics: {} }));
    expect(plan()).toMatchObject({ status: 1, out: expect.stringContaining('@<кооператив>/<имя>') });
  });
});

/**
 * Хвост журнала бэкенда: функция модуля с подменённым запуском docker,
 * вызванная отдельным процессом (модуль ESM). Возвращает итог и вызовы docker.
 */
function logTail(answers: Record<string, { status: number; stdout?: string; stderr?: string; error?: boolean }>): { tail: any; calls: string[][] } {
  const code = `import { backendLogTail } from ${JSON.stringify(DEV_MODE)};
const answers = ${JSON.stringify(answers)};
const calls = [];
const run = (bin, args) => { calls.push([bin, ...args]); const a = answers[args[0]] ?? { status: 1 }; return { ...a, error: a.error ? new Error('ENOENT') : undefined }; };
console.log(JSON.stringify({ tail: backendLogTail('@voskhod/demo', '/src/demo/backend', run), calls }));`;
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  if (out.status !== 0) throw new Error(out.stderr);
  return JSON.parse(out.stdout);
}

describe('app-kit dev — журнал бэкенда при неудаче', () => {
  it('[apps.dev-mode.app-kit.side.02] бэкенд не прошёл проверку здоровья — хвост журнала его контейнера в терминале; нет контейнера либо docker — без журнала', () => {
    const lines = Array.from({ length: 15 }, (_, i) => `src/main.ts: error TS2305 строка ${i + 1}`).join('\n');
    const found = logTail({ ps: { status: 0, stdout: 'ext-voskhod-demo\n' }, logs: { status: 0, stdout: `${lines}\n`, stderr: 'Exited\n' } });
    expect(found.tail).toEqual({ name: 'ext-voskhod-demo', text: `${lines}\nExited` });
    expect(found.calls[0]).toEqual(['docker', 'ps', '-a', '--filter', 'label=coop.extension.package=@voskhod/demo', '--filter', 'volume=/src/demo/backend', '--format', '{{.Names}}']);
    expect(found.calls[1]).toEqual(['docker', 'logs', '--tail', '15', 'ext-voskhod-demo']);

    expect(logTail({ ps: { status: 0, stdout: '\n' } }).tail).toBeNull();
    expect(logTail({ ps: { status: 0, error: true } }).tail).toBeNull();
    expect(logTail({ ps: { status: 0, stdout: 'ext-voskhod-demo\n' }, logs: { status: 1, stderr: 'No such container' } }).tail).toBeNull();
  });
});

describe('app-kit dev — подключение к стенду', () => {
  let server: Server;
  let requests: Array<{ method?: string; url?: string; secret?: string; body: any }>;
  let answer: (req: IncomingMessage) => { status: number; body: unknown };

  beforeEach(async () => {
    requests = [];
    answer = () => ({ status: 200, body: { version: 'dev', frontend_base: null, backend: null } });
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        requests.push({ method: req.method, url: req.url, secret: req.headers['server-secret'] as string, body: raw ? JSON.parse(raw) : undefined });
        const { status, body } = answer(req);
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });

  afterEach(async () => {
    await new Promise<void>((done) => server.close(() => done()));
  });

  const stand = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  it('[apps.dev-mode.app-kit.happy.02] подключение с секретом узла; Ctrl+C выключает режим и завершает команду', async () => {
    manifest({ frontend: { frame: 'frontend/frame.html' } });
    write('frontend/frame.html', '<p>x</p>');
    const child = spawn(process.execPath, [CLI, 'dev', app, '--stand', stand()], { env: { ...process.env, SERVER_SECRET: 'node-secret' } });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    await new Promise<void>((done, fail) => {
      const timer = setInterval(() => {
        if (out.includes('Ctrl+C — выключить')) {
          clearInterval(timer);
          done();
        }
      }, 50);
      child.on('exit', () => fail(new Error(out)));
    });
    child.kill('SIGINT');
    const code = await new Promise<number | null>((done) => child.on('exit', done));
    expect(code).toBe(0);
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual(['POST /v1/internal/apps-dev/voskhod/demo', 'DELETE /v1/internal/apps-dev/voskhod/demo']);
    expect(requests.every((r) => r.secret === 'node-secret')).toBe(true);
    expect(requests[0].body.descriptor.html).toBe('<p>x</p>');
    // Секрет узла в терминал не выводится.
    expect(out).not.toContain('node-secret');
  }, 20_000);

  it('[apps.dev-mode.app-kit.break.02] стенд без режима разработки либо без секрета — отказ с подсказкой', () => {
    manifest({ frontend: { frame: 'frontend/frame.html' } });
    write('frontend/frame.html', '<p>x</p>');
    const noSecret = spawnSync(process.execPath, [CLI, 'dev', app, '--stand', 'http://127.0.0.1:9'], { encoding: 'utf8', env: { ...process.env, SERVER_SECRET: '' } });
    expect(noSecret.status).toBe(2);
    expect(noSecret.stderr).toContain('SERVER_SECRET');
  });

  it('[apps.dev-mode.app-kit.break.03] ядро стенда отвечает 404 — подсказка включить APPS_DEV_MODE', async () => {
    manifest({ frontend: { frame: 'frontend/frame.html' } });
    write('frontend/frame.html', '<p>x</p>');
    answer = () => ({ status: 404, body: { message: 'Cannot POST' } });
    const child = spawn(process.execPath, [CLI, 'dev', app, '--stand', stand()], { env: { ...process.env, SERVER_SECRET: 'node-secret' } });
    let err = '';
    child.stderr.on('data', (chunk) => (err += chunk));
    const code = await new Promise<number | null>((done) => child.on('exit', done));
    expect(code).toBe(1);
    expect(err).toContain('APPS_DEV_MODE=true');
  }, 20_000);
});

/**
 * Связка исходников пакетов mono (`app-kit dev --link ui-kit`, 04.12.2026):
 * правка ui-kit доходила до рамки только после выпуска пакета и обновления
 * версии роботом. Связка монтирует `src` пакета из чекаута mono поверх `src`
 * установленного пакета; package.json и lock-файл приложения не меняются.
 */
describe('app-kit dev — связка исходников пакетов mono', () => {
  let mono: string;

  beforeEach(() => {
    mono = mkdtempSync(join(tmpdir(), 'app-kit-mono-'));
    manifest({ frontend: { dist: 'frontend/dist', workspace: { name: 'demo' } } });
    write('frontend/node_modules/vite/package.json', '{}');
    write('frontend/vite.config.ts', 'export default {};');
  });

  afterEach(() => rmSync(mono, { recursive: true, force: true }));

  function monoPackage(dir: string, pkg: Record<string, unknown>): void {
    mkdirSync(join(mono, 'components', dir, 'src'), { recursive: true });
    writeFileSync(join(mono, 'components', dir, 'package.json'), JSON.stringify(pkg));
  }

  function linked(link: string[]): { status: number | null; out: string; plan?: any } {
    const options = JSON.stringify({ user: '1000:1000', link, monoRoot: mono });
    const code = `import { devPlan } from ${JSON.stringify(DEV_MODE)}; try { console.log(JSON.stringify(devPlan(${JSON.stringify(app)}, ${options}))); } catch (e) { console.error(e.message); process.exit(1); }`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    return { status: run.status, out: `${run.stdout}${run.stderr}`, plan: run.status === 0 ? JSON.parse(run.stdout) : undefined };
  }

  it('[apps.dev-mode.link.happy.01] --link ui-kit — src чекаута mono поверх src пакета из npm, Vite с конфигом режима связки', () => {
    monoPackage('ui-kit', { name: '@coopenomics/ui-kit', main: './src/index.ts', files: ['src'] });
    mkdirSync(join(app, 'frontend/node_modules/.pnpm/ui-kit@1/node_modules/@coopenomics/ui-kit/src'), { recursive: true });
    mkdirSync(join(app, 'frontend/node_modules/@coopenomics'), { recursive: true });
    spawnSync('ln', ['-s', '../.pnpm/ui-kit@1/node_modules/@coopenomics/ui-kit', join(app, 'frontend/node_modules/@coopenomics/ui-kit')]);
    const { status, out, plan: p } = linked(['ui-kit']);
    expect(out).not.toContain('Error');
    expect(status).toBe(0);
    expect(p.body.frontend.links).toEqual([
      { source: join(mono, 'components/ui-kit/src'), target: join(app, 'frontend/node_modules/.pnpm/ui-kit@1/node_modules/@coopenomics/ui-kit/src') },
    ]);
    expect(p.body.frontend.config).toBe('node_modules/.app-kit/vite.dev.config.mjs');
    expect(p.linkConfig.text).toContain("import app from '../../vite.config.ts';");
    expect(p.linkConfig.text).toContain('["@coopenomics/ui-kit"]');
    expect(p.linkConfig.text).toContain("server.watcher.emit('change'");
    // Путь пакета с версией в конфиг не вшит: после переустановки зависимостей
    // конфиг находит пакет заново (09.12.2026).
    expect(p.linkConfig.text).not.toContain('ui-kit@1');
    expect(p.linkConfig.text).toContain("realpathSync(join(FRONT, 'node_modules', name))");
    // Файлы связки — без кеша браузера, иначе перезагрузка брала старый код.
    expect(p.linkConfig.text).toContain("'no-cache'");
  });

  it('[apps.dev-mode.link.side.01] без --link — фронт как прежде: ни связок, ни своего конфига Vite', () => {
    const { status, plan: p } = linked([]);
    expect(status).toBe(0);
    expect(p.body.frontend.links).toBeUndefined();
    expect(p.body.frontend.config).toBeUndefined();
    expect(p.linkConfig).toBeNull();
  });

  it('[apps.dev-mode.link.break.01] пакет со сборкой, пакет не во фронте либо нет в чекауте — отказ с причиной', () => {
    monoPackage('sdk', { name: '@coopenomics/sdk', main: './dist/index.cjs', files: ['dist'] });
    expect(linked(['sdk']).out).toContain('поставляется сборкой');
    monoPackage('ui-kit', { name: '@coopenomics/ui-kit', main: './src/index.ts', files: ['src'] });
    expect(linked(['ui-kit']).out).toContain('нет в зависимостях фронта');
    expect(linked(['nope']).out).toContain('нет ');
    expect(linked(['../x']).status).toBe(1);
  });
});
