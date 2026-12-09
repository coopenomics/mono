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
import { existsSync, mkdirSync, readFileSync, realpathSync, watch, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devFrameDescriptor, frameDescriptor } from './frame-descriptor.mjs';

/** Образ dev-сервера фронта, если приложение не назвало свой. */
export const DEFAULT_NODE_IMAGE = 'node:22-slim';

/** Пауза после последнего изменения файла: сборка пишет файлы пачкой. */
const RELOAD_DEBOUNCE_MS = 1500;

/** Чекаут mono, из которого запущен набор: `components/app-kit/scripts` → корень. */
export const MONO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Конфиг Vite режима связки — в node_modules фронта: в git и в выпуск он не попадает. */
export const DEV_LINK_CONFIG = 'node_modules/.app-kit/vite.dev.config.mjs';

/** Конфиг Vite приложения, который конфиг режима связки дополняет. */
const APP_VITE_CONFIGS = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'];

/**
 * Связка исходников пакетов mono (`app-kit dev --link ui-kit`, 04.12.2026).
 * Приложение берёт пакеты mono из npm, поэтому правка ui-kit доходила до
 * рамки только после выпуска пакета и обновления версии роботом — минуты на
 * каждую мелкую правку. Связка монтирует папку `src` пакета из чекаута mono
 * на место `src` установленного пакета: зависимости пакета остаются те, что
 * стоят по lock-файлу, package.json и lock-файл приложения не меняются,
 * выпуск и робот версий работают как прежде.
 *
 * Связывается только пакет, который поставляет исходники (`files: src`,
 * вход в `./src/`): пакет со сборкой без сборки не подключить.
 *
 * @throws Error — пакета нет в чекауте mono, он поставляется сборкой либо не стоит во фронте.
 */
export function linkPlan(frontendDir, names, monoRoot = MONO_ROOT) {
  return names.map((short) => {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(short)) throw new Error(`--link ${short}: имя папки пакета в components/ чекаута mono (ui-kit)`);
    const pkgDir = join(monoRoot, 'components', short);
    const manifest = join(pkgDir, 'package.json');
    if (!existsSync(manifest)) throw new Error(`--link ${short}: нет ${manifest}`);
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    const sources = Array.isArray(pkg.files) && pkg.files.includes('src') && typeof pkg.main === 'string' && pkg.main.startsWith('./src/');
    if (!sources) throw new Error(`--link ${short}: ${pkg.name} поставляется сборкой — связка без сборки только для пакетов с исходниками (src)`);
    const installed = join(frontendDir, 'node_modules', pkg.name);
    if (!existsSync(installed)) throw new Error(`--link ${short}: ${pkg.name} нет в зависимостях фронта ${frontendDir}`);
    return { name: pkg.name, source: join(pkgDir, 'src'), target: join(realpathSync(installed), 'src') };
  });
}

/**
 * Конфиг Vite режима связки: конфиг приложения как есть плюс наблюдение за
 * исходниками связанных пакетов. Vite не следит за node_modules, поэтому
 * сохранение файла пакета передаётся ему событием изменения: модуль
 * пересобирается, рамка обновляется без перезагрузки стола.
 *
 * Папки связки конфиг находит сам при каждом запуске Vite (09.12.2026): путь
 * пакета в node_modules содержит версию и меняется при переустановке
 * зависимостей, вшитый путь оставлял наблюдение на несуществующей папке.
 * Файлы связки Vite отдаёт без кеша браузера: из node_modules он отдаёт их
 * с пометкой immutable на год, и перезагрузка страницы брала старый код.
 */
export function linkViteConfig(frontendDir, links) {
  const appConfig = APP_VITE_CONFIGS.find((file) => existsSync(join(frontendDir, file)));
  const names = JSON.stringify(links.map((link) => link.name));
  return [
    '// Создан app-kit dev --link: конфиг Vite приложения и наблюдение за',
    '// исходниками пакетов mono, подключёнными поверх пакетов из npm.',
    '// Только для режима разработки; в git и в выпуск не попадает.',
    "import { realpathSync, watch } from 'node:fs';",
    "import { join } from 'node:path';",
    "import { fileURLToPath } from 'node:url';",
    "import { mergeConfig } from 'vite';",
    appConfig ? `import app from '../../${appConfig}';` : 'const app = {};',
    '',
    `const LINKED = ${names};`,
    '// Папки связки — по установленным пакетам на момент запуска Vite.',
    "const FRONT = fileURLToPath(new URL('../../', import.meta.url));",
    "const LINKED_DIRS = LINKED.map((name) => join(realpathSync(join(FRONT, 'node_modules', name)), 'src'));",
    '// Адреса файлов связки: путь пакета без версии.',
    'const LINKED_URLS = LINKED.map((name) => `/node_modules/${name}/src/`);',
    '',
    'const linkWatch = {',
    "  name: 'app-kit-dev-link',",
    '  configureServer(server) {',
    '    for (const dir of LINKED_DIRS) {',
    '      watch(dir, { recursive: true }, (_event, file) => {',
    "        if (file) server.watcher.emit('change', join(dir, String(file)));",
    '      });',
    '    }',
    '    // Связка — без кеша браузера: правка видна после обычной перезагрузки.',
    '    server.middlewares.use((req, res, next) => {',
    '      if (LINKED_URLS.some((part) => String(req.url).includes(part))) {',
    '        const setHeader = res.setHeader.bind(res);',
    "        res.setHeader = (key, value) => setHeader(key, String(key).toLowerCase() === 'cache-control' ? 'no-cache' : value);",
    '      }',
    '      next();',
    '    });',
    '  },',
    '};',
    '',
    'export default async (env) => {',
    "  const base = (typeof app === 'function' ? await app(env) : await app) ?? {};",
    '  return mergeConfig(base, { plugins: [linkWatch], optimizeDeps: { exclude: LINKED } });',
    '};',
    '',
  ].join('\n');
}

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
export function devPlan(appDir, { nodeImage = DEFAULT_NODE_IMAGE, user, link = [], monoRoot = MONO_ROOT } = {}) {
  const root = resolve(appDir);
  const manifestFile = join(root, 'package.json');
  if (!existsSync(manifestFile)) throw new Error(`нет ${manifestFile}: запустите команду в папке приложения`);
  const pkg = JSON.parse(readFileSync(manifestFile, 'utf8'));
  const { scope, name } = packageParts(pkg.name);
  const coopenomics = pkg.coopenomics ?? {};
  const body = { coopenomics };
  const watches = [];
  let linkConfig = null;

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
    if (link.length > 0) {
      const links = linkPlan(frontendDir, link, monoRoot);
      body.frontend.links = links.map(({ source, target }) => ({ source, target }));
      body.frontend.config = DEV_LINK_CONFIG;
      linkConfig = { file: join(frontendDir, DEV_LINK_CONFIG), text: linkViteConfig(frontendDir, links), links };
    }
  } else if (typeof frontend.frame === 'string' && frontend.frame.length > 0) {
    // Одна страница: dev-сервера нет, описатель со страницей шлётся заново после правки.
    const frameFile = join(root, frontend.frame);
    body.descriptor = { ...frameDescriptor(pkg), html: readFileSync(frameFile, 'utf8') };
    watches.push({ dir: dirname(frameFile), reason: 'страница рамки' });
  }
  if (!body.backend && !body.descriptor) throw new Error('в package.json нет coopenomics.backend и coopenomics.frontend — подключать нечего');
  if (link.length > 0 && !body.frontend) throw new Error('--link: у приложения нет фронта со сборкой Vite (coopenomics.frontend.dist)');
  watches.push({ dir: root, reason: 'манифест', file: 'package.json' });
  return { scope, name, packageId: `@${scope}/${name}`, body, watches, linkConfig };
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
export async function runDev(appDir, { stand, secret, nodeImage, user, link = [], log = (line) => process.stdout.write(`${line}\n`) }) {
  const plan = devPlan(appDir, { nodeImage, user, link });
  if (plan.linkConfig) {
    mkdirSync(dirname(plan.linkConfig.file), { recursive: true });
    writeFileSync(plan.linkConfig.file, plan.linkConfig.text);
  }
  const base = `/v1/internal/apps-dev/${plan.scope}/${plan.name}`;
  log(`app-kit dev: ${plan.packageId} из ${resolve(appDir)} → ${stand}`);
  if (plan.body.backend) log(`  бэкенд: ${plan.body.backend.image}, ${plan.body.backend.command.join(' ')}`);
  if (plan.body.frontend) log(`  фронт: dev-сервер Vite (${plan.body.frontend.image}) из ${plan.body.frontend.sourceDir}`);
  for (const item of plan.linkConfig?.links ?? []) log(`  связка: ${item.name} из ${item.source} — правка видна без выпуска пакета`);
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

  // Сторож регистрации (08.12.2026, слово владельца): оркестратор держит
  // «приложение из исходников» в памяти и теряет его при перезапуске — стол
  // молча возвращался к выпущенной версии. Адрес фронта режима разработки
  // отвечает 404, пока приложение не подключено: тогда подключаем заново.
  if (started?.frontend_base) {
    const probe = `${stand}${String(started.frontend_base).replace(/^\/backend/, '')}index.html`;
    let reattaching = false;
    // Переустановка зависимостей фронта меняет путь связанного пакета (в нём
    // версия): контейнер фронта монтировал исходники на старое место, и правка
    // пакета до рамки не доходила (09.12.2026). Сторож сверяет путь и
    // подключает приложение заново — контейнер получает новое монтирование.
    const linkTargets = () => {
      try {
        return linkPlan(plan.body.frontend.sourceDir, link).map((item) => item.target).join('|');
      } catch {
        return null;
      }
    };
    let linkedTo = link.length > 0 && plan.body.frontend ? linkTargets() : null;
    // timing: schedule — проверка регистрации раз в 15 с, ответ стенда — ничтожная нагрузка
    setInterval(async () => {
      if (stopping || reattaching) return;
      try {
        const now = linkedTo === null ? null : linkTargets();
        if (now && now !== linkedTo) {
          reattaching = true;
          linkedTo = now;
          log('зависимости фронта переустановлены — подключаю связку к новому пакету');
          const again = await standRequest(stand, secret, 'POST', base, devPlan(appDir, { nodeImage, user, link }).body);
          if (plan.body.backend) log(backendLine(again?.backend));
          return;
        }
        const res = await fetch(probe, { method: 'GET' });
        if (res.status !== 404) return;
        reattaching = true;
        log('оркестратор стенда забыл приложение (перезапуск) — подключаю заново');
        const again = await standRequest(stand, secret, 'POST', base, devPlan(appDir, { nodeImage, user, link }).body);
        if (plan.body.backend) log(backendLine(again?.backend));
        showFailure(again?.backend);
      } catch (e) {
        log(`подключение заново не удалось: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        reattaching = false;
      }
    }, 15_000);
  }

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
      const fresh = devPlan(appDir, { nodeImage, user, link });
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
