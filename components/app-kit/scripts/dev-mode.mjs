/**
 * Режим разработки приложения каталога — `app-kit dev` (решение владельца
 * 04.12.2026).
 *
 * Выпуск (образ, публикация, модерация, установка) идёт минуты на каждую
 * правку. В режиме разработки стенд берёт приложение прямо из исходников:
 *
 *  - бэкенд — контейнер `ext-…` с тем же именем, сетью и окружением, что у
 *    выпуска, но из базового образа бэкенда и с папкой исходников; процесс
 *    наблюдает за файлами и перезапускается после сохранения;
 *  - фронт — dev-сервер Vite в сети приложений; рамка стола открывает его по
 *    прежнему адресу `…/v1/apps-frontend/<scope>/<name>/dev/`, правка видна в
 *    рамке без перезагрузки стола;
 *  - права и реестры ядро берёт из package.json папки, без модерации и без
 *    согласия председателя.
 *
 * Ctrl+C выключает режим: стенд возвращается к выпущенной версии.
 * Работает только на стенде с `APPS_DEV_MODE=true` у ядра и оркестратора;
 * команда запускается на машине стенда — контейнеры монтируют её папки.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, watch } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { devFrameDescriptor, frameDescriptor } from './frame-descriptor.mjs';

/** Образ dev-сервера фронта, если приложение не назвало свой. */
export const DEFAULT_NODE_IMAGE = 'node:22-slim';

/** Пауза после последнего изменения файла: сборка пишет файлы пачкой. */
const RELOAD_DEBOUNCE_MS = 1500;

/** Базовый образ бэкенда — первая строка `FROM` Dockerfile (стадия сборки с Node.js). */
export function dockerBaseImage(dockerfile) {
  for (const line of dockerfile.split('\n')) {
    const match = /^\s*FROM\s+(.+)$/i.exec(line);
    if (!match) continue;
    const words = match[1].trim().split(/\s+/).filter((word) => !word.startsWith('--'));
    if (words[0]) return words[0];
  }
  return null;
}

/** Файл запуска из `scripts.start` (`node dist/main.js`) либо поля main. */
function mainFileOf(pkg) {
  const start = typeof pkg.scripts?.start === 'string' ? pkg.scripts.start : '';
  const match = /\bnode\s+(?:--[^\s]+\s+)*([^\s]+\.[cm]?js)\b/.exec(start);
  if (match) return match[1];
  return typeof pkg.main === 'string' ? pkg.main : 'dist/main.js';
}

/**
 * Команда бэкенда с наблюдением за файлами и папка, изменения в которой
 * означают перезапуск процесса:
 *  - `scripts["start:dev"]` либо `scripts.dev` (`nest start --watch`, `ts-node-dev`);
 *  - иначе компилятор TypeScript в режиме наблюдения и `node --watch-path`
 *    по папке сборки.
 */
export function backendCommand(pkg, hasFile) {
  for (const script of ['start:dev', 'dev']) {
    if (typeof pkg.scripts?.[script] === 'string') {
      return { command: ['npm', 'run', script], watchDir: 'src' };
    }
  }
  const tsconfig = hasFile('tsconfig.build.json') ? 'tsconfig.build.json' : 'tsconfig.json';
  const main = mainFileOf(pkg).replace(/^\.\//, '');
  const outDir = main.includes('/') ? main.split('/')[0] : '.';
  const tsc = `node node_modules/typescript/bin/tsc -p ${tsconfig}`;
  return {
    command: ['sh', '-c', `${tsc} && { ${tsc} --watch --preserveWatchOutput & exec node --watch-path=${outDir} ${main}; }`],
    watchDir: outDir,
  };
}

/** Имя пакета `@scope/name` → части; иначе ошибка. */
export function packageParts(name) {
  const match = /^@([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})$/.exec(name ?? '');
  if (!match) throw new Error(`имя пакета ${name ?? '(нет)'} — @<кооператив>/<имя>`);
  return { scope: match[1], name: match[2] };
}

/**
 * План подключения: запрос к ядру стенда и папки наблюдения. Чистая
 * функция от папки приложения — её проверяют тесты набора.
 *
 * @throws Error — нет манифеста, зависимостей либо ни бэкенда, ни фронта.
 */
export function devPlan(appDir, { nodeImage = DEFAULT_NODE_IMAGE, user } = {}) {
  const root = resolve(appDir);
  const manifestFile = join(root, 'package.json');
  if (!existsSync(manifestFile)) throw new Error(`нет ${manifestFile}: запустите команду в папке приложения`);
  const pkg = JSON.parse(readFileSync(manifestFile, 'utf8'));
  const { scope, name } = packageParts(pkg.name);
  const coopenomics = pkg.coopenomics ?? {};
  const body = { coopenomics };
  const watches = [];

  const backendDir = join(root, 'backend');
  if (coopenomics.backend && existsSync(join(backendDir, 'package.json'))) {
    if (!existsSync(join(backendDir, 'node_modules'))) {
      throw new Error(`нет ${join(backendDir, 'node_modules')}: установите зависимости бэкенда (pnpm install в backend)`);
    }
    const backendPkg = JSON.parse(readFileSync(join(backendDir, 'package.json'), 'utf8'));
    const dockerfile = join(backendDir, 'Dockerfile');
    const image = (existsSync(dockerfile) && dockerBaseImage(readFileSync(dockerfile, 'utf8'))) || nodeImage;
    const { command, watchDir } = backendCommand(backendPkg, (file) => existsSync(join(backendDir, file)));
    body.backend = { sourceDir: backendDir, command, image, ...(user ? { user } : {}) };
    watches.push({ dir: join(backendDir, watchDir), reason: 'бэкенд' });
  }

  const frontend = coopenomics.frontend ?? {};
  if (typeof frontend.dist === 'string' && frontend.dist.length > 0) {
    const frontendDir = join(root, dirname(frontend.dist));
    if (!existsSync(join(frontendDir, 'node_modules', 'vite', 'package.json'))) {
      throw new Error(`нет vite в ${join(frontendDir, 'node_modules')}: установите зависимости фронта (pnpm install в ${dirname(frontend.dist)})`);
    }
    body.descriptor = devFrameDescriptor(pkg);
    body.frontend = { sourceDir: frontendDir, image: nodeImage, ...(user ? { user } : {}) };
  } else if (typeof frontend.frame === 'string' && frontend.frame.length > 0) {
    // Одна страница: dev-сервера нет, описатель со страницей шлётся заново после правки.
    const frameFile = join(root, frontend.frame);
    body.descriptor = { ...frameDescriptor(pkg), html: readFileSync(frameFile, 'utf8') };
    watches.push({ dir: dirname(frameFile), reason: 'страница рамки' });
  }
  if (!body.backend && !body.descriptor) throw new Error('в package.json нет coopenomics.backend и coopenomics.frontend — подключать нечего');
  watches.push({ dir: root, reason: 'манифест', file: 'package.json' });
  return { scope, name, packageId: `@${scope}/${name}`, body, watches };
}

/** Запрос к ядру стенда с секретом узла; ответ — JSON либо ошибка с текстом отказа. */
async function standRequest(stand, secret, method, path, body) {
  const res = await fetch(`${stand}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'server-secret': secret },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    if (res.status === 404 && method === 'POST' && !path.endsWith('/reload')) {
      throw new Error('ядро стенда не знает режима разработки: на стенде не включён APPS_DEV_MODE=true (ядро и оркестратор)');
    }
    const message = data && typeof data === 'object' ? data.message : data;
    throw new Error(`${res.status}: ${Array.isArray(message) ? message.join('; ') : String(message ?? res.statusText)}`);
  }
  return data;
}

/** Сколько последних строк журнала бэкенда показать при неудаче. */
const LOG_TAIL_LINES = 15;

/**
 * Хвост журнала контейнера бэкенда из исходников: при неудаче причина
 * (ошибка сборки, падение при старте) видна сразу, без поиска контейнера.
 * Контейнер ищется по пакету и по папке исходников — на машине может
 * работать несколько стендов с тем же приложением. `null` — контейнера нет
 * либо docker недоступен.
 */
export function backendLogTail(packageId, sourceDir, run = spawnSync, lines = LOG_TAIL_LINES) {
  const ps = run(
    'docker',
    ['ps', '-a', '--filter', `label=coop.extension.package=${packageId}`, '--filter', `volume=${sourceDir}`, '--format', '{{.Names}}'],
    { encoding: 'utf8' },
  );
  if (ps.error || ps.status !== 0) return null;
  const name = String(ps.stdout ?? '').split('\n').map((line) => line.trim()).find(Boolean);
  if (!name) return null;
  const logs = run('docker', ['logs', '--tail', String(lines), name], { encoding: 'utf8' });
  if (logs.error || logs.status !== 0) return null;
  return { name, text: `${logs.stdout ?? ''}${logs.stderr ?? ''}`.trimEnd() };
}

/** Строка исхода бэкенда для терминала. */
function backendLine(outcome) {
  if (!outcome || typeof outcome !== 'object') return 'бэкенд: нет ответа оркестратора';
  if (outcome.status === 'applied') return `бэкенд: работает (${outcome.packageId ?? ''})`;
  return `бэкенд: ${outcome.status ?? 'неизвестно'} — ${outcome.reason ?? ''} ${outcome.detail ?? ''}`.trim();
}

/**
 * Подключить приложение из исходников и держать подключение до Ctrl+C.
 *
 * @returns Promise, который не завершается: процесс выходит по сигналу.
 */
export async function runDev(appDir, { stand, secret, nodeImage, user, log = (line) => process.stdout.write(`${line}\n`) }) {
  const plan = devPlan(appDir, { nodeImage, user });
  const base = `/v1/internal/apps-dev/${plan.scope}/${plan.name}`;
  log(`app-kit dev: ${plan.packageId} из ${resolve(appDir)} → ${stand}`);
  if (plan.body.backend) log(`  бэкенд: ${plan.body.backend.image}, ${plan.body.backend.command.join(' ')}`);
  if (plan.body.frontend) log(`  фронт: dev-сервер Vite (${plan.body.frontend.image}) из ${plan.body.frontend.sourceDir}`);
  log('  первый запуск собирает исходники — до нескольких минут');

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    log(`\n${signal}: выключаю режим разработки, стенд возвращается к выпущенной версии`);
    try {
      await standRequest(stand, secret, 'DELETE', base);
      log('выключено');
      process.exit(0);
    } catch (e) {
      log(`не выключено: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    }
  };
  process.on('SIGINT', () => void stop('Ctrl+C'));
  process.on('SIGTERM', () => void stop('SIGTERM'));

  const started = await standRequest(stand, secret, 'POST', base, plan.body);
  const showFailure = (outcome) => {
    if (!plan.body.backend || outcome?.status !== 'failed') return;
    const tail = backendLogTail(plan.packageId, plan.body.backend.sourceDir);
    log(tail ? `журнал ${tail.name}, последние строки:\n${tail.text}` : 'журнал бэкенда недоступен: контейнер не найден');
  };
  if (plan.body.backend) log(backendLine(started?.backend));
  showFailure(started?.backend);
  if (started?.frontend_base) log(`фронт: рамка открывает ${started.frontend_base}index.html`);
  log(`журнал контейнеров: docker ps --filter name=${plan.name}; docker logs -f <имя контейнера>`);
  log('откройте приложение на столе стенда; Ctrl+C — выключить режим');

  let timer = null;
  let pending = false;
  let running = false;
  const reload = async () => {
    if (stopping) return;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      // Манифест и описатель — заново: права и страницы могли измениться.
      const fresh = devPlan(appDir, { nodeImage, user });
      const res = await standRequest(stand, secret, 'POST', `${base}/reload`, { coopenomics: fresh.body.coopenomics, descriptor: fresh.body.descriptor });
      log(res?.backend ? `перезапуск: ${backendLine(res.backend)}` : 'описатель фронта обновлён');
      showFailure(res?.backend);
    } catch (e) {
      log(`перезапуск не принят: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      running = false;
      if (pending) {
        pending = false;
        schedule();
      }
    }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    // timing: debounce — сборка пишет файлы пачкой, перезапуск один
    timer = setTimeout(() => void reload(), RELOAD_DEBOUNCE_MS);
  };
  for (const target of plan.watches) {
    if (!existsSync(target.dir)) continue;
    watch(target.dir, { recursive: !target.file }, (_event, file) => {
      if (target.file && file !== target.file) return;
      if (typeof file === 'string' && file.split(/[\\/]/).includes('node_modules')) return;
      schedule();
    });
  }
  return new Promise(() => {});
}
