#!/usr/bin/env node
/**
 * @coopenomics/app-kit — набор издателя приложений каталога (487-37).
 *
 *   npx @coopenomics/app-kit create @<кооператив>/<имя> ["Заголовок"] [--catalog <адрес>]
 *   npx @coopenomics/app-kit publish [папка приложения] [--catalog <адрес>]
 *   npx @coopenomics/app-kit cut [patch|minor|major|X.Y.Z]
 *   npx @coopenomics/app-kit testnet
 *   npx @coopenomics/app-kit production
 *
 * `create` копирует образец приложения из папки template набора и даёт копии
 * свои имена: приложения одного узла подключены к общей схеме GraphQL и к
 * одному рабочему столу, имена обязаны быть уникальными. Адрес каталога
 * записывается в поле `catalog.url` манифеста приложения: команда выпуска
 * читает адрес из этого поля.
 *
 * `publish` собирает образ бэкенда, публикует пакет и подаёт выпуск —
 * scripts/catalog-release.sh набора. Ключ API берётся из переменной
 * CATALOG_PUBLISHER_TOKEN, из файла .catalog-key папки приложения либо
 * спрашивается в терминале при первом выпуске и сохраняется в .catalog-key.
 *
 * `cut`, `testnet`, `production` — выпуск по веткам, как у mono: версия
 * поднимается один раз на dev, тот же коммит перематывается в testnet, затем
 * в main. Каталог получает выпуск от CI репозитория (.gitea/workflows/release.yml):
 * пуш в testnet — тестовый каталог, пуш в main — боевой. Ключ издателя живёт
 * в секретах репозитория, на машине издателя его нет.
 *
 * Требуется: Node.js 18+, npm, bash, curl и запущенный Docker.
 *
 * SDK приложение берёт только версией из npm (правило `package-source`).
 * Выпуск mono публикует пакеты с меткой `latest`, CI mono публикует
 * промежуточные версии из dev с меткой `dev` (.github/workflows/dev-packages.yaml).
 * Набор, запущенный из чекаута mono, создаёт каркас на версии `dev`.
 *
 *   app-kit dev [папка] [--stand <адрес ядра>]  режим разработки: стенд берёт
 *                                     приложение из исходников (scripts/dev-mode.mjs)
 *
 *   app-kit sdk <dev|latest|X.Y.Z>   пакеты mono в приложении — эта версия
 *   app-kit link [чекаут mono]        локальная работа: пакеты из чекаута mono
 *   app-kit unlink                    вернуть версии из npm
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Чекаут mono, если набор запущен из него (`components/app-kit/bin`). */
const MONO_CHECKOUT = existsSync(join(KIT, '..', 'extension-sdk', 'package.json')) ? resolve(KIT, '..', '..') : null;
/** Части приложения со своим package.json. */
const APP_PARTS = ['backend', 'frontend'];
/** Файл `app-kit link`: версии из npm, которые вернёт `app-kit unlink`. Не коммитится. */
const LINK_FILE = '.app-kit-link.json';
const KIT_VERSION = JSON.parse(readFileSync(join(KIT, 'package.json'), 'utf8')).version;
/** Имя приложения: от 2 до 12 символов a–z и 1–5, первая — буква; то же правило у стола разработчика. */
const NAME_RE = /^[a-z][a-z1-5]{1,11}$/;
/** Пространство имён — имя аккаунта кооператива в цепи. */
const SCOPE_RE = /^[a-z1-5.]{1,12}$/;
const TOKEN_PREFIX = 'cpt_';
const KEY_FILE = '.catalog-key';

function fail(message, code = 2) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function usage() {
  return [
    'Набор издателя приложений каталога.',
    '',
    '  npx @coopenomics/app-kit create @<кооператив>/<имя> ["Заголовок"] [--catalog <адрес>]',
    '  npx @coopenomics/app-kit publish [папка приложения] [--catalog <адрес>]',
    '  npx @coopenomics/app-kit check [--update]   храповик правил платформы в исходниках (выпуск проверяет его до сборки)',
    '',
    'Режим разработки на стенде (APPS_DEV_MODE=true), без выпуска; Ctrl+C — вернуть выпуск:',
    '  SERVER_SECRET=<секрет узла> npx @coopenomics/app-kit dev [папка] [--stand <адрес ядра>] [--node-image <образ>] [--link ui-kit]',
    '      --link ui-kit — исходники ui-kit из чекаута mono поверх пакета из npm: правка видна без выпуска',
    '',
    'Пакеты mono (SDK) в приложении — только версией из npm:',
    '  npx @coopenomics/app-kit sdk [auto|dev|latest|X.Y.Z]  поставить версию; auto — опубликованное позже из dev и latest',
    '  app-kit link [чекаут mono]                         локальная работа: пакеты из чекаута mono',
    '  app-kit unlink                                     вернуть версии из npm (до коммита)',
    '',
    'Выпуск по веткам (CI репозитория выпускает в каталог контура ветки):',
    '  npx @coopenomics/app-kit cut [patch|minor|major|X.Y.Z]   версия и тег на dev',
    '  npx @coopenomics/app-kit testnet [--wait]                dev → testnet: тестовый каталог',
    '  npx @coopenomics/app-kit production [--wait]             testnet → main: боевой каталог (ворота: зелёный release.yml на testnet)',
    '',
    'Срочное исправление продакшна без накопленного в dev:',
    '  npx @coopenomics/app-kit hotfix <коммит> [<коммит> …]    ветка hotfix/vX.Y.Z от main: тестовый каталог',
    '  npx @coopenomics/app-kit hotfix-production [--wait]      исправление в main (боевой каталог) и обратно в dev',
    '',
    'Команды с подставленными именем и адресом каталога показывает стол разработчика,',
    'страница «Выпуск из терминала».',
  ].join('\n');
}

/** Параметры со значением: `--catalog <адрес>` либо `--catalog=<адрес>`. */
const VALUE_OPTIONS = ['catalog', 'stand', 'node-image', 'link'];

/** Позиционные аргументы и параметры со значением. */
function parseArgs(argv) {
  const positional = [];
  const options = {};
  let wait = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const option = VALUE_OPTIONS.find((name) => arg === `--${name}` || arg.startsWith(`--${name}=`));
    if (option) options[option] = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : (argv[(i += 1)] ?? '');
    else if (arg === '--wait') wait = true;
    else if (arg === '--help' || arg === '-h') positional.unshift('help');
    else positional.push(arg);
  }
  return {
    positional,
    wait,
    catalog: (options.catalog ?? '').replace(/\/+$/, ''),
    stand: (options.stand ?? '').replace(/\/+$/, ''),
    nodeImage: options['node-image'] ?? '',
    link: (options.link ?? '').split(',').map((item) => item.trim()).filter(Boolean),
  };
}

// ── create ────────────────────────────────────────────────────────────────

/** Версия пакета mono в npm по метке (`dev`, `latest`); пусто, если метки нет. */
function npmTag(tag, name = '@coopenomics/extension-sdk') {
  const r = spawnSync('npm', ['view', name, `dist-tags.${tag}`], { encoding: 'utf8' });
  return r.status === 0 ? (r.stdout ?? '').trim() : '';
}

/** Версия SDK для нового каркаса: набор из npm — своя, набор из чекаута mono — `dev`. */
function scaffoldSdkVersion() {
  if (!MONO_CHECKOUT) return KIT_VERSION;
  const dev = npmTag('dev') || npmTag('latest');
  if (!dev) fail('Не получена версия SDK из npm (метки dev и latest): проверьте доступ к registry.npmjs.org.', 1);
  return dev;
}

/** Замены имён образца: порядок важен — сначала точные формы. */
function renameSources(dir, scope, name, pascal) {
  // Имена схемы образца — с приставкой по имени пакета (`Exampleapp…`,
  // `exampleapp…`): оркестратор узла не подключает приложение, чьи типы и
  // поля запросов начинаются не с неё (@coopenomics/extension-sdk/subgraph-rules).
  // Имя пакета из a–z и 1–5 — ключ приставки целиком.
  const replacements = [
    [/@voskhod\/exampleapp/g, `@${scope}/${name}`],
    [/Exampleapp/g, pascal],
    [/EXAMPLEAPP/g, name.toUpperCase()],
    [/exampleapp/g, name],
  ];
  const wanted = /\.(ts|js|json|html)$|^Dockerfile$/;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist') renameSources(file, scope, name, pascal);
    } else if (wanted.test(entry.name)) {
      const before = readFileSync(file, 'utf8');
      const after = replacements.reduce((text, [from, to]) => text.replace(from, to), before);
      if (after !== before) writeFileSync(file, after);
    }
  }
}

function writeManifest(dest, { scope, name, title, catalog, sdkVersion }) {
  const file = join(dest, 'package.json');
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  pkg.name = `@${scope}/${name}`;
  pkg.version = '0.1.0';
  pkg.description = `${title} — приложение каталога.`;
  pkg.coopenomics.backend.image = `${scope}/${name}:0.1.0`;
  pkg.coopenomics.frontend = {
    frame: pkg.coopenomics.frontend?.frame ?? 'frontend/frame.html',
    workspace: { name, title, icon: pkg.coopenomics.frontend?.workspace?.icon ?? 'extension' },
  };
  pkg.catalog.publisher = { ...(pkg.catalog.publisher ?? {}), coopname: scope };
  if (catalog) pkg.catalog.url = catalog;
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);

  // Бэкенд берёт SDK приложений версией из npm (scaffoldSdkVersion).
  const backendFile = join(dest, 'backend', 'package.json');
  const backend = readFileSync(backendFile, 'utf8').replaceAll('__APP_KIT_SDK_VERSION__', sdkVersion);
  const parsed = JSON.parse(backend);
  parsed.version = '0.1.0';
  parsed.description = `Бэкенд приложения @${scope}/${name}.`;
  writeFileSync(backendFile, `${JSON.stringify(parsed, null, 2)}\n`);

  const frameFile = join(dest, 'frontend', 'frame.html');
  writeFileSync(frameFile, readFileSync(frameFile, 'utf8').replace(/Example App/g, title));
}

function writeReadme(dest, { scope, name, title }) {
  writeFileSync(
    join(dest, 'README.md'),
    [
      `# @${scope}/${name}`,
      '',
      `${title} — приложение каталога. Каркас создан командой \`npx @coopenomics/app-kit create\`.`,
      '',
      '| Часть | Где |',
      '| --- | --- |',
      '| манифест пакета, права ядра (`coopenomics.ports`, `coopenomics.chainActions`) | `package.json` |',
      '| фронт для изолированной рамки стола | `frontend/frame.html` |',
      '| бэкенд (GraphQL, порты ядра) и его образ | `backend/` |',
      '',
      '## Выпуск',
      '',
      '```bash',
      'npx @coopenomics/app-kit publish',
      '```',
      '',
      'Первый выпуск ждёт модератора каталога. Обновление без новых прав ядра каталог',
      'активирует сам. Перед каждым обновлением поднимите `version` в `package.json`.',
      '',
      'Ключ API выпускает стол разработчика, страница «Ключи API». На сервере сборки',
      'ключ задаёт переменная `CATALOG_PUBLISHER_TOKEN`.',
      '',
    ].join('\n'),
  );
}

/** Каркас приложения из шаблона: имена, манифест, README, SDK версией из npm. */
function scaffold(dest, { scope, name, pascal, title, catalog }) {
  if (existsSync(dest)) fail(`Папка ${dest} уже существует — удалите её или выберите другое имя.`, 1);
  const sdkVersion = scaffoldSdkVersion();
  cpSync(join(KIT, 'template'), dest, { recursive: true });
  renameSources(dest, scope, name, pascal);
  writeManifest(dest, { scope, name, title, catalog, sdkVersion });
  writeReadme(dest, { scope, name, title });
  return sdkVersion;
}

/**
 * Образец @voskhod/exampleapp из шаблона набора — для Blackbox: тест выпуска
 * проверяет тот шаблон, который получит издатель. До 04.12.2026 тест выпускал
 * копию образца из репозитория каталога, и копия отстала от шаблона.
 */
function example(args) {
  const dest = resolve(process.cwd(), args.positional[0] ?? 'exampleapp');
  const catalog = args.catalog || (process.env.CATALOG_URL ?? '').replace(/\/+$/, '');
  scaffold(dest, { scope: 'voskhod', name: 'exampleapp', pascal: 'Exampleapp', title: 'Example App', catalog });
  process.stdout.write(`Образец: ${dest}\n`);
}

function create(args) {
  const [target, titleArg] = args.positional;
  const match = /^@([^/]+)\/(.+)$/.exec(target ?? '');
  const scope = match ? match[1] : (process.env.APP_SCOPE ?? '');
  const name = match ? match[2] : (target ?? '');
  if (!NAME_RE.test(name)) fail(`Имя «${name}»: от 2 до 12 символов a–z и 1–5, первая — буква.\n\n${usage()}`);
  if (!SCOPE_RE.test(scope)) fail(`Укажите пакет полностью: @<кооператив>/${name || '<имя>'}.\n\n${usage()}`);
  if (name === 'exampleapp') fail('Имя exampleapp занято образцом — выберите другое.');
  const pascal = name[0].toUpperCase() + name.slice(1);
  const title = titleArg || process.env.APP_TITLE || pascal;
  const catalog = args.catalog || (process.env.CATALOG_URL ?? '').replace(/\/+$/, '');
  const dest = resolve(process.cwd(), name);
  const sdkVersion = scaffold(dest, { scope, name, pascal, title, catalog });

  process.stdout.write(
    [
      `Каркас:  ${dest}`,
      `Пакет:   @${scope}/${name} 0.1.0`,
      `Каталог: ${catalog || 'не задан — укажите --catalog при выпуске'}`,
      `SDK:     npm ${sdkVersion}`,
      '',
      'Выпуск:',
      `  cd ${name}`,
      `  ${MONO_CHECKOUT ? 'app-kit' : 'npx @coopenomics/app-kit'} publish`,
      '',
    ].join('\n'),
  );
}

// ── пакеты mono в приложении: sdk, link, unlink ───────────────────────────

/**
 * Публичные пакеты mono — те, что CI mono публикует одной версией
 * (dev-packages.yaml, выпуск). Пакеты @coopenomics из других репозиториев
 * (docs-templates, docs-factory) выходят своими версиями и в список не входят.
 */
const MONO_PACKAGES = new Set([
  '@coopenomics/app-kit',
  '@coopenomics/auth',
  '@coopenomics/extension-kit',
  '@coopenomics/extension-sdk',
  '@coopenomics/i18n',
  '@coopenomics/innercoop',
  '@coopenomics/intercoop',
  '@coopenomics/jurisdictions',
  '@coopenomics/notifications',
  '@coopenomics/sdk',
  '@coopenomics/signing',
  '@coopenomics/ui-kit',
  'cooptypes',
]);

function isMonoPackage(name) {
  return MONO_PACKAGES.has(name);
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** package.json частей приложения (бэкенд, фронт), которые есть в папке. */
function partManifests(appDir) {
  return APP_PARTS.map((part) => ({ part, dir: join(appDir, part), file: join(appDir, part, 'package.json') })).filter((m) => existsSync(m.file));
}

/**
 * Установка зависимостей части приложения. Сборочные сценарии зависимостей
 * приложение не одобряет списком: строгая проверка pnpm 11 их не останавливает.
 * `lockfileOnly` — только lock-файл, без node_modules.
 */
function pnpmInstall(dir, { lockfileOnly = false } = {}) {
  // Промежуточная версия dev моложе суток (minimumReleaseAge pnpm 11): ключом
  // командной строки — переменную окружения npm_config_* pnpm 11 не читает.
  const flags = ['--config.minimum-release-age=0', '--config.strict-dep-builds=false'];
  const r = spawnSync('pnpm', ['install', ...flags, ...(lockfileOnly ? ['--lockfile-only'] : [])], { cwd: dir, stdio: 'inherit' });
  if (r.status !== 0) fail(`pnpm install в ${dir} завершился с ошибкой.`, 1);
}

/** Убрать переопределения пакетов mono; пустой раздел pnpm удаляется. */
function dropMonoOverrides(pkg) {
  const overrides = pkg.pnpm?.overrides;
  if (!overrides) return;
  for (const name of Object.keys(overrides)) if (isMonoPackage(name)) delete overrides[name];
  if (Object.keys(overrides).length === 0) delete pkg.pnpm.overrides;
  if (Object.keys(pkg.pnpm).length === 0) delete pkg.pnpm;
}

/**
 * Архивы пакетов mono в vendor/ части приложения — прежний способ взять SDK
 * до выпуска (до 04.12.2026). Удаляются архивы пакетов mono; пустая папка и
 * строки `COPY vendor` образа — тоже.
 */
function dropVendor(dir) {
  const vendor = join(dir, 'vendor');
  if (!existsSync(vendor)) return;
  for (const file of readdirSync(vendor)) if (/^(coopenomics-|cooptypes[-.])/.test(file)) rmSync(join(vendor, file));
  const rest = readdirSync(vendor).filter((file) => file !== 'README.md');
  if (rest.length > 0) return;
  rmSync(vendor, { recursive: true, force: true });
  const dockerfile = join(dir, 'Dockerfile');
  if (existsSync(dockerfile)) {
    // Строки COPY vendor и комментарий шаблона о папке (`# vendor/ — …` до первой строки без #).
    let comment = false;
    const lines = readFileSync(dockerfile, 'utf8').split('\n').filter((line) => {
      if (/^#\s*vendor\//.test(line)) comment = true;
      else if (!line.startsWith('#')) comment = false;
      return !comment && !/^COPY\s+vendor\s/.test(line);
    });
    writeFileSync(dockerfile, lines.join('\n'));
  }
}

/** Строка YAML — запись пакета mono в списке либо словаре (`'@coopenomics/x': …`, `- cooptypes`). */
const MONO_YAML_ENTRY = new RegExp(`^\\s+(-\\s+)?['"]?(${[...MONO_PACKAGES].map((n) => n.replace('/', '\\/')).join('|')}|@coopenomics\\/\\*)(['"@:]|\\s|$)`);
/** Исключение возраста выпуска для пакетов mono: промежуточная версия dev свежая. */
const MONO_RELEASE_AGE_COMMENT = '# Пакеты mono: промежуточная версия из dev (app-kit sdk dev) моложе суток.';
const MONO_RELEASE_AGE_EXCLUDE = [...MONO_PACKAGES].map((name) => `  - '${name}'`);

/**
 * pnpm-workspace.yaml части приложения, если он есть: переопределения пакетов
 * mono удаляются, исключение возраста выпуска (`minimumReleaseAge` pnpm 11 —
 * сутки) для пакетов mono записывается — иначе свежая версия dev не
 * установится. Нового файла команда не создаёт: образ бэкенда собирает pnpm 9.
 *
 * pnpm 9 в образе бэкенда (`corepack prepare pnpm@9.15.9`) читает файл как
 * описание рабочей области и без поля `packages` отказывает любой команде
 * (`packages field missing or empty`) — `pnpm run build` в Dockerfile падал,
 * выпуск в каталог останавливался (Blackbox two-coop, 04.12.2026). Поле
 * `packages: ['.']` записывается, если его нет: pnpm 11 оно не мешает.
 */
function allowFreshMonoPackages(dir) {
  const file = join(dir, 'pnpm-workspace.yaml');
  if (!existsSync(file)) return;
  const lines = readFileSync(file, 'utf8').replace(/\n+$/, '').split('\n');
  const out = [];
  let block = '';
  for (const line of lines) {
    if (line === MONO_RELEASE_AGE_COMMENT) continue;
    const key = /^([A-Za-z][\w-]*):/.exec(line);
    if (key) block = key[1];
    if ((block === 'overrides' || block === 'minimumReleaseAgeExclude') && MONO_YAML_ENTRY.test(line)) continue;
    out.push(line);
  }
  // Ключ без записей — убрать.
  const cleaned = out.filter((line, i) => {
    const key = /^(overrides|minimumReleaseAgeExclude):\s*$/.exec(line);
    return !key || /^\s+/.test(out[i + 1] ?? '');
  });
  if (!cleaned.some((line) => /^packages:/.test(line))) cleaned.unshift('packages:', "  - '.'");
  const at = cleaned.findIndex((line) => /^minimumReleaseAgeExclude:\s*$/.test(line));
  if (at >= 0) cleaned.splice(at + 1, 0, ...MONO_RELEASE_AGE_EXCLUDE);
  else cleaned.push(MONO_RELEASE_AGE_COMMENT, 'minimumReleaseAgeExclude:', ...MONO_RELEASE_AGE_EXCLUDE);
  writeFileSync(file, `${cleaned.join('\n')}\n`);
}

/** Время публикации версий пакета в npm: версия → ISO-время; npm не ответил — пустой объект. */
function npmPublishTimes(name = '@coopenomics/extension-sdk') {
  const r = spawnSync('npm', ['view', name, 'time', '--json'], { encoding: 'utf8' });
  if (r.status !== 0) return {};
  try {
    return JSON.parse(r.stdout) ?? {};
  } catch {
    return {};
  }
}

/** Требования пакета mono к соседям (`peerDependencies`) в версии; npm не ответил — пусто. */
function npmPeers(name, version) {
  const r = spawnSync('npm', ['view', `${name}@${version}`, 'peerDependencies', '--json'], { encoding: 'utf8' });
  if (r.status !== 0 || !(r.stdout ?? '').trim()) return {};
  try {
    return JSON.parse(r.stdout) ?? {};
  } catch {
    return {};
  }
}

/** Все версии пакета в npm; npm не ответил — пусто. */
function npmVersions(name) {
  const r = spawnSync('npm', ['view', name, 'versions', '--json'], { encoding: 'utf8' });
  if (r.status !== 0) return [];
  try {
    const list = JSON.parse(r.stdout);
    return Array.isArray(list) ? list : [String(list)];
  } catch {
    return [];
  }
}

/**
 * Выпуск платформы по метке: старшая из меток пакетов, которые берёт
 * приложение. Библиотеки публикуются только при изменении (487-69), и метка
 * одного SDK может отставать от выпуска платформы. `auto` — то из меток dev и
 * latest, что опубликовано позже (scripts/sdk-version.mjs).
 */
async function resolveSdkVersion(wanted, used) {
  if (/^\d/.test(wanted)) return wanted;
  const { pickSdkVersion, maxVersion } = await import('../scripts/sdk-version.mjs');
  const names = used.length > 0 ? used : ['@coopenomics/extension-sdk'];
  const tagged = (tag) => maxVersion(names.map((name) => npmTag(tag, name)));
  if (wanted !== 'auto') return tagged(wanted);
  const dev = tagged('dev');
  const latest = tagged('latest');
  const times = Object.assign({}, ...names.map((name) => npmPublishTimes(name)));
  return pickSdkVersion(dev, latest, times);
}

/**
 * app-kit sdk <auto|dev|latest|X.Y.Z>: все пакеты mono частей приложения — одной
 * версией из npm. `dev` — последняя промежуточная версия из dev mono, `latest`
 * — последний выпуск, `auto` — что из них опубликовано позже (робот «Пакеты mono»
 * приложения, .gitea/workflows/sdk.yml). Архивы vendor/ и переопределения пакетов mono
 * удаляются, lock-файлы обновляет pnpm install --lockfile-only.
 */
async function sdk(args) {
  const appDir = process.cwd();
  if (existsSync(join(appDir, LINK_FILE))) fail('Пакеты подключены из чекаута mono: сначала app-kit unlink.');
  const wanted = args.positional[0] ?? 'auto';
  const parts = partManifests(appDir);
  if (parts.length === 0) fail(`В ${appDir} нет backend/package.json и frontend/package.json.`);
  // Точные версии соседей, которых требуют пакеты mono выбранной версии (Б20):
  // шаблоны документов и фабрика выходят своими версиями.
  const { pinnedPeers, applyPinnedPeers, versionUpTo } = await import('../scripts/sdk-version.mjs');
  const used = new Set(parts.flatMap(({ file }) => {
    const pkg = readJson(file);
    return ['dependencies', 'devDependencies'].flatMap((field) => Object.keys(pkg[field] ?? {})).filter(isMonoPackage);
  }));
  const version = await resolveSdkVersion(wanted, [...used]);
  if (!version) fail(`В npm нет метки ${wanted} у пакетов mono приложения.`, 1);
  // Своя версия у каждого пакета: последняя не старше выпуска платформы (487-69).
  const versionOf = new Map();
  for (const name of used) {
    const picked = versionUpTo(npmVersions(name), version);
    if (!picked) fail(`У ${name} в npm нет версии не старше ${version}.`, 1);
    versionOf.set(name, picked);
  }
  let pins;
  try {
    pins = pinnedPeers([...used].map((name) => npmPeers(name, versionOf.get(name))), isMonoPackage);
  } catch (e) {
    fail(`app-kit sdk: ${e instanceof Error ? e.message : String(e)}`, 1);
  }
  for (const { part, dir, file } of parts) {
    const pkg = readJson(file);
    const names = [];
    for (const field of ['dependencies', 'devDependencies']) {
      for (const name of Object.keys(pkg[field] ?? {})) {
        if (!isMonoPackage(name)) continue;
        pkg[field][name] = versionOf.get(name);
        names.push(`${name} ${versionOf.get(name)}`);
      }
    }
    const peers = applyPinnedPeers(pkg, pins);
    if (peers.length > 0) process.stdout.write(`${part}: требование пакетов mono — ${peers.join(', ')}\n`);
    dropMonoOverrides(pkg);
    writeJson(file, pkg);
    dropVendor(dir);
    if (names.length > 0 || peers.length > 0) {
      allowFreshMonoPackages(dir);
      pnpmInstall(dir, { lockfileOnly: true });
    }
    process.stdout.write(`${part}: ${names.length > 0 ? `выпуск ${version}: ${names.join(', ')}` : 'пакетов mono нет'}\n`);
  }
}

/** Публичные пакеты чекаута mono: имя → папка пакета. */
function monoPackageDirs(mono) {
  const components = join(mono, 'components');
  const dirs = new Map();
  for (const dir of readdirSync(components)) {
    const file = join(components, dir, 'package.json');
    if (!existsSync(file)) continue;
    const pkg = readJson(file);
    if (!pkg.private && pkg.name) dirs.set(pkg.name, join(components, dir));
  }
  return dirs;
}

/**
 * app-kit link [чекаут mono] [--no-build]: локальная работа над приложением
 * вместе с правкой SDK. Пакеты mono частей приложения указывают на папки
 * чекаута (`link:`), вложенные — тоже (переопределения pnpm). Набор собирает
 * нужные пакеты чекаута и устанавливает зависимости. Версии из npm сохраняются в
 * .app-kit-link.json, `app-kit unlink` их возвращает. Ссылку `link:` выпуск
 * не примет (правило package-source): перед коммитом — unlink.
 */
function link(args) {
  const appDir = process.cwd();
  if (existsSync(join(appDir, LINK_FILE))) fail('Пакеты уже подключены из чекаута mono (app-kit unlink — вернуть версии из npm).');
  const noBuild = args.positional.includes('--no-build');
  const mono = resolve(args.positional.find((a) => !a.startsWith('--')) ?? MONO_CHECKOUT ?? '.');
  if (!existsSync(join(mono, 'components'))) fail(`${mono} — не чекаут mono: укажите путь, app-kit link <чекаут mono>.`);
  const dirs = monoPackageDirs(mono);
  const parts = partManifests(appDir);
  const saved = { mono, parts: {} };
  const direct = new Set();
  for (const { part, file } of parts) {
    const pkg = readJson(file);
    saved.parts[part] = { dependencies: {}, devDependencies: {}, overrides: { ...(pkg.pnpm?.overrides ?? {}) } };
    for (const field of ['dependencies', 'devDependencies']) {
      for (const name of Object.keys(pkg[field] ?? {})) {
        if (!dirs.has(name)) continue;
        saved.parts[part][field][name] = pkg[field][name];
        pkg[field][name] = `link:${dirs.get(name)}`;
        direct.add(name);
      }
    }
    pkg.pnpm = { ...(pkg.pnpm ?? {}), overrides: { ...(pkg.pnpm?.overrides ?? {}) } };
    for (const [name, dir] of dirs) pkg.pnpm.overrides[name] = `link:${dir}`;
    writeJson(file, pkg);
  }
  if (direct.size === 0) fail('В приложении нет пакетов mono.');
  writeJson(join(appDir, LINK_FILE), saved);
  if (!noBuild) {
    // Пакет и всё, от чего он зависит в mono (`<имя>...`).
    const filters = [...direct].flatMap((name) => ['--filter', `${name}...`]);
    const r = spawnSync('nice', ['-n', '19', 'pnpm', ...filters, 'run', 'build'], { cwd: mono, stdio: 'inherit' });
    if (r.status !== 0) fail('Сборка пакетов mono завершилась с ошибкой: ссылки остались, исправьте сборку и запустите pnpm install.', 1);
  }
  for (const { dir } of parts) pnpmInstall(dir);
  process.stdout.write(`Пакеты из ${mono}: ${[...direct].join(', ')}. Перед коммитом — app-kit unlink.\n`);
}

/** app-kit unlink: вернуть версии из npm, сохранённые app-kit link. */
function unlink() {
  const appDir = process.cwd();
  const linkFile = join(appDir, LINK_FILE);
  if (!existsSync(linkFile)) fail('Пакеты не подключены из чекаута mono: возвращать нечего.');
  const saved = readJson(linkFile);
  for (const { part, dir, file } of partManifests(appDir)) {
    const before = saved.parts?.[part];
    if (!before) continue;
    const pkg = readJson(file);
    for (const field of ['dependencies', 'devDependencies']) {
      for (const [name, spec] of Object.entries(before[field] ?? {})) if (pkg[field]?.[name]) pkg[field][name] = spec;
    }
    pkg.pnpm = { ...(pkg.pnpm ?? {}), overrides: before.overrides ?? {} };
    if (Object.keys(pkg.pnpm.overrides).length === 0) delete pkg.pnpm.overrides;
    if (Object.keys(pkg.pnpm).length === 0) delete pkg.pnpm;
    writeJson(file, pkg);
    pnpmInstall(dir);
  }
  rmSync(linkFile);
  process.stdout.write('Пакеты mono — снова версиями из npm.\n');
}

// ── publish ───────────────────────────────────────────────────────────────

function askHidden(question) {
  return new Promise((resolveAnswer) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    // Ввод ключа не отображается на экране.
    rl._writeToOutput = (chunk) => {
      if (chunk.includes(question)) process.stdout.write(chunk);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolveAnswer(answer.trim());
    });
  });
}

async function publisherToken(appDir, pkgName) {
  const fromEnv = (process.env.CATALOG_PUBLISHER_TOKEN ?? '').trim();
  if (fromEnv) return fromEnv;
  const keyFile = join(appDir, KEY_FILE);
  if (existsSync(keyFile)) return readFileSync(keyFile, 'utf8').trim();
  if (!process.stdin.isTTY) fail('Нет ключа API: задайте CATALOG_PUBLISHER_TOKEN либо запустите команду в терминале.');
  process.stdout.write(`Ключ API для ${pkgName} выпускает стол разработчика, страница «Ключи API».\n`);
  const token = await askHidden(`Ключ ${TOKEN_PREFIX}…: `);
  if (!token.startsWith(TOKEN_PREFIX)) fail(`Ключ API начинается с ${TOKEN_PREFIX} — проверьте, что ключ скопирован целиком.`);
  writeFileSync(keyFile, `${token}\n`, { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  process.stdout.write(`Ключ сохранён: ${keyFile}\n`);
  return token;
}

async function publish(args) {
  const appDir = resolve(process.cwd(), args.positional[0] ?? '.');
  const manifestFile = join(appDir, 'package.json');
  if (!existsSync(manifestFile)) fail(`Нет package.json в ${appDir}. Запустите команду из папки приложения.`);
  const pkg = JSON.parse(readFileSync(manifestFile, 'utf8'));
  const catalog = args.catalog || (process.env.CATALOG_URL ?? '').replace(/\/+$/, '') || pkg.catalog?.url;
  if (!catalog) fail('Адрес каталога не задан: укажите --catalog <адрес> либо поле catalog.url в package.json.');
  const token = await publisherToken(appDir, pkg.name);

  process.stdout.write(`Выпуск ${pkg.name} ${pkg.version} → ${catalog}\n`);
  const run = spawnSync('bash', [join(KIT, 'scripts', 'catalog-release.sh')], {
    stdio: 'inherit',
    env: { ...process.env, CATALOG_URL: catalog, CATALOG_PUBLISHER_TOKEN: token, PACKAGE_DIR: appDir },
  });
  if (run.error) fail(`Команда выпуска не запустилась: ${run.error.message}. Требуется bash.`, 1);
  if (run.status === 0) {
    process.stdout.write('\nГотово. Следующий выпуск: поднимите version в package.json и повторите команду.\n');
  } else if (!process.env.CATALOG_PUBLISHER_TOKEN && existsSync(join(appDir, KEY_FILE))) {
    process.stdout.write(`\nКаталог отклонил ключ — удалите ${join(appDir, KEY_FILE)} и выпустите новый ключ на столе разработчика.\n`);
  }
  process.exit(run.status ?? 1);
}

// ── cut / testnet / production ───────────────────────────────────────────
//
// Выпуск приложения по веткам (487-42, слово владельца 01.12.2026): издатель
// не выпускает руками, выпуск делает CI репозитория по пушу в ветку контура.
// Ветки testnet и main своих коммитов не несут — только перемотка вперёд,
// поэтому слияний и конфликтов версий между ветками не бывает.

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const RELEASE_BRANCHES = { testnet: 'dev', production: 'testnet' };
const TARGET_BRANCH = { testnet: 'testnet', production: 'main' };

/** git в папке приложения; capture — вернуть вывод, иначе показать его издателю. */
function git(argv, { capture = false, allowFail = false } = {}) {
  const run = spawnSync('git', argv, { encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
  if (run.error) fail(`git не запустился: ${run.error.message}`, 1);
  if (run.status !== 0 && !allowFail) fail(`git ${argv.join(' ')}: ${(run.stderr ?? '').trim() || 'отказ'}`, 1);
  return run.status === 0 ? (run.stdout ?? '').trim() : null;
}

/** Следующая версия: вид подъёма или явная X.Y.Z; явная обязана быть больше текущей. */
function nextVersion(current, bump) {
  const now = SEMVER_RE.exec(current);
  if (!now) fail(`Версия ${current} в package.json не вида X.Y.Z.`);
  const [major, minor, patch] = now.slice(1).map(Number);
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  if (bump === 'major') return `${major + 1}.0.0`;
  const wanted = SEMVER_RE.exec(bump);
  if (!wanted) fail(`Неизвестный подъём версии «${bump}»: patch, minor, major или X.Y.Z.`);
  const [a, b, c] = wanted.slice(1).map(Number);
  const greater = a !== major ? a > major : b !== minor ? b > minor : c > patch;
  if (!greater) fail(`Версия ${bump} не больше текущей ${current}: каталог принимает только новую версию.`);
  return bump;
}

/** Сколько раз cut повторяет выпуск, если за время выпуска робот или издатель записал в dev на сервере новые коммиты. */
const CUT_ATTEMPTS = 3;

/**
 * Версия и тег на dev: один коммит «release: vX.Y.Z», его потом перематывают вверх.
 *
 * Ветка и тег отправляются атомарно (находка Б11 аудита приложений каталога,
 * 06.12.2026): робот «Пакеты mono» раз в час пишет в ту же ветку dev. Без
 * --atomic сервер отклонял ветку, но принимал тег — тег оставался вне ветки, и
 * перемотка testnet по тегу уводила контур мимо истории dev. Теперь при отказе
 * сервер не принимает ни ветку, ни тег; cut откатывает свой коммит и тег,
 * подтягивает dev и повторяет.
 */
async function cut(args) {
  if (!existsSync('package.json')) fail('Нет package.json: запустите команду из папки приложения.');
  const branch = git(['branch', '--show-current'], { capture: true });
  if (branch !== 'dev') fail(`Версию поднимают на ветке dev, сейчас — ${branch || 'отсоединённый HEAD'}.`);
  if (git(['status', '--porcelain'], { capture: true })) fail('В рабочей копии есть незафиксированные правки: зафиксируйте их до выпуска.');

  const { checkLegalVersionGate } = await import('../scripts/legal-version-gate.mjs');
  const remoteUrl = git(['remote', 'get-url', 'origin'], { capture: true, allowFail: true }) || '';

  for (let attempt = 1; attempt <= CUT_ATTEMPTS; attempt += 1) {
    git(['pull', '-q', '--ff-only', 'origin', 'dev']);
    git(['fetch', '-q', '--tags', 'origin']);

    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    const version = nextVersion(pkg.version, args.positional[0] ?? 'patch');
    if (attempt === 1) {
      const legalGate = await checkLegalVersionGate({ remoteUrl, releaseVersion: version });
      if (legalGate.warning) process.stderr.write(`${legalGate.warning}\n`);
      if (!legalGate.ok) fail(legalGate.message, legalGate.exitCode ?? 3);
      if (legalGate.message) process.stdout.write(`Ворота версии открыты: ${legalGate.message}\n`);
    }
    const tag = `v${version}`;
    if (git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { capture: true, allowFail: true })) {
      fail(`Тег ${tag} уже есть: выберите другую версию.`);
    }
    const before = git(['rev-parse', 'HEAD'], { capture: true });
    pkg.version = version;
    writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
    git(['add', 'package.json']);
    git(['commit', '-q', '-m', `release: ${tag}`]);
    git(['tag', '-a', tag, '-m', `${pkg.name} ${version}`]);
    if (git(['push', '-q', '--atomic', 'origin', 'dev', tag], { allowFail: true }) !== null) {
      process.stdout.write(`${pkg.name} ${version}: коммит и тег ${tag} на dev.\nДальше: npx @coopenomics/app-kit testnet\n`);
      return;
    }
    // Сервер не принял ни ветку, ни тег: откат своего коммита и тега, повтор от свежего dev.
    git(['tag', '-d', tag], { capture: true });
    git(['reset', '-q', '--hard', before]);
    process.stdout.write(`сервер отклонил выпуск: в dev записаны новые коммиты — повтор выпуска (${attempt} из ${CUT_ATTEMPTS}).\n`);
  }
  fail(`dev на сервере менялся во время каждой из ${CUT_ATTEMPTS} попыток: повторите cut позже.`, 1);
}

/**
 * Перемотка ветки контура: testnet — к последнему тегу выпуска на dev (не к
 * голове dev: невыпущенные коммиты в каталог не попадают), main — к testnet.
 * Пуш без --force: разошедшуюся ветку сервер не перепишет.
 */
async function promote(command, args) {
  const { checkReleaseGate, parseGiteaRemote, waitForRelease } = await import('../scripts/release-gate.mjs');
  const { checkLegalVersionGate } = await import('../scripts/legal-version-gate.mjs');
  const source = RELEASE_BRANCHES[command];
  const target = TARGET_BRANCH[command];
  git(['fetch', '-q', '--tags', 'origin']);
  const from = command === 'testnet'
    ? git(['describe', '--tags', '--abbrev=0', '--match', 'v*', `origin/${source}`], { capture: true, allowFail: true })
    : `origin/${source}`;
  if (!from) fail('На dev нет тега выпуска: сначала npx @coopenomics/app-kit cut.');
  const sha = git(['rev-parse', '--verify', `${from}^{commit}`], { capture: true });
  const remoteUrl = git(['remote', 'get-url', 'origin'], { capture: true, allowFail: true }) || '';
  const remote = parseGiteaRemote(remoteUrl);
  const current = git(['rev-parse', '--verify', '--quiet', `origin/${target}`], { capture: true, allowFail: true });
  if (current === sha) {
    process.stdout.write(`${target} уже на ${from}: выпускать нечего.\n`);
    if (args.wait) {
      const waited = await waitForRelease({
        remoteUrl,
        branch: target,
        sha,
        onTick: (line) => process.stdout.write(`  ${line}\n`),
      });
      if (!waited.ok) fail(waited.message, 1);
      process.stdout.write(`✓ Выпуск ${target} (${sha.slice(0, 9)}) зелёный: ${waited.run.html_url}\n`);
    }
    return;
  }
  if (current && git(['merge-base', '--is-ancestor', current, sha], { capture: true, allowFail: true }) === null) {
    fail(`Ветка ${target} разошлась с ${from}: в ней есть коммиты, которых нет в ${source}. Перемотка невозможна.`);
  }
  const pkgJsonAtSha = git(['show', `${sha}:package.json`], { capture: true, allowFail: true });
  if (pkgJsonAtSha) {
    const releaseVersion = JSON.parse(pkgJsonAtSha).version;
    const legalGate = await checkLegalVersionGate({ remoteUrl, releaseVersion });
    if (legalGate.warning) process.stderr.write(`${legalGate.warning}\n`);
    if (!legalGate.ok) fail(legalGate.message, legalGate.exitCode ?? 3);
    if (legalGate.message) process.stdout.write(`Ворота версии открыты: ${legalGate.message}\n`);
  }
  if (command === 'production') {
    const gate = checkReleaseGate({ remoteUrl, branch: 'testnet', sha });
    if (gate.warning) process.stderr.write(`${gate.warning}\n`);
    if (!gate.ok) fail(gate.message, 3);
    if (gate.run) process.stdout.write(`Ворота открыты: testnet release.yml #${gate.run.id} зелёный.\n`);
  }
  git(['push', '-q', 'origin', `${sha}:refs/heads/${target}`]);
  const catalog = target === 'main' ? 'боевой каталог' : 'тестовый каталог';
  process.stdout.write(`${target} → ${from} (${sha.slice(0, 9)}). CI репозитория выпускает приложение в ${catalog}.\n`);
  if (remote) process.stdout.write(`Конвейер: ${remote.baseUrl}/${remote.owner}/${remote.repo}/actions\n`);
  if (args.wait) {
    const waited = await waitForRelease({
      remoteUrl,
      branch: target,
      sha,
      onTick: (line) => process.stdout.write(`  ${line}\n`),
    });
    if (!waited.ok) fail(waited.message, 1);
    process.stdout.write(`✓ Выпуск ${target} (${sha.slice(0, 9)}) в ${catalog} завершён: ${waited.run.html_url}\n`);
  } else if (command === 'testnet') {
    process.stdout.write('После зелёного release.yml на testnet: npx @coopenomics/app-kit production\n');
  }
}

// ── hotfix ────────────────────────────────────────────────────────────────

/**
 * Срочное исправление продакшна (находка П12 аудита приложений каталога,
 * слово владельца 06.12.2026). Обычный выпуск идёт dev → testnet → main и
 * несёт в продакшн всё, что накопилось в dev; «Стол заказов» 0.2.5–0.2.7
 * поэтому выпускали боковыми ветками release/* мимо набора.
 *
 * `hotfix` строит ветку hotfix/vX.Y.Z от main и переносит в неё только
 * указанные коммиты. Номер — следующий после всех тегов выпуска: каталог
 * принимает только новую версию. Ветку testnet команда не трогает — в ней
 * обычно лежат функции dev, которых в продакшне нет, и перемотка вернула бы её назад.
 * CI выпускает ветку hotfix/* в тестовый каталог.
 *
 * `hotfix-production` перематывает main на тег исправления (боевой каталог) и
 * вливает исправление в dev: следующий обычный выпуск его содержит, а
 * перемотка testnet и main остаётся перемоткой вперёд.
 */
const HOTFIX_PREFIX = 'hotfix/';

/** Последний выпуск среди тегов vX.Y.Z; `null` — выпусков нет. */
function latestReleaseTag(tags) {
  let best = null;
  for (const tag of tags) {
    const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
    if (!m) continue;
    const v = m.slice(1).map(Number);
    if (!best || v[0] > best[0] || (v[0] === best[0] && (v[1] > best[1] || (v[1] === best[1] && v[2] > best[2])))) best = v;
  }
  return best;
}

/** Вернуть издателя на его ветку; ветку исправления удалить, если она не отправлена. */
function hotfixAbort(branch, home, message) {
  git(['cherry-pick', '--abort'], { capture: true, allowFail: true });
  git(['checkout', '-q', home], { capture: true, allowFail: true });
  git(['branch', '-D', branch], { capture: true, allowFail: true });
  fail(message, 1);
}

function hotfix(args) {
  if (!existsSync('package.json')) fail('Нет package.json: запустите команду из папки приложения.');
  const commits = args.positional;
  if (commits.length === 0) fail('Укажите коммиты исправления: npx @coopenomics/app-kit hotfix <коммит> [<коммит> …].');
  if (git(['status', '--porcelain'], { capture: true })) fail('В рабочей копии есть незафиксированные правки: зафиксируйте их до выпуска.');
  git(['fetch', '-q', '--tags', 'origin']);
  if (!git(['rev-parse', '--verify', '--quiet', 'origin/main'], { capture: true, allowFail: true })) {
    fail('Ветки main нет: продакшн ещё не выпускался — выпустите обычным путём (cut, testnet, production).');
  }
  const shas = commits.map((c) => git(['rev-parse', '--verify', `${c}^{commit}`], { capture: true, allowFail: true }) ?? fail(`Коммит ${c} не найден.`));
  const last = latestReleaseTag(git(['tag', '--list', 'v*'], { capture: true }).split('\n'));
  if (!last) fail('Тегов выпуска нет: срочное исправление строится от выпущенной версии.');
  const version = `${last[0]}.${last[1]}.${last[2] + 1}`;
  const tag = `v${version}`;
  const branch = `${HOTFIX_PREFIX}${tag}`;
  const home = git(['branch', '--show-current'], { capture: true }) || git(['rev-parse', 'HEAD'], { capture: true });

  git(['checkout', '-q', '-b', branch, 'origin/main']);
  for (const sha of shas) {
    if (git(['cherry-pick', '-x', sha], { capture: true, allowFail: true }) === null) {
      hotfixAbort(branch, home, `Коммит ${sha.slice(0, 9)} не переносится на main без конфликта: перенесите исправление вручную на ветку от main либо выпустите обычным путём.`);
    }
  }
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  pkg.version = version;
  writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
  git(['add', 'package.json']);
  git(['commit', '-q', '-m', `release: ${tag} (срочное исправление)`]);
  git(['tag', '-a', tag, '-m', `${pkg.name} ${version} — срочное исправление`]);
  if (git(['push', '-q', '--atomic', 'origin', branch, tag], { allowFail: true }) === null) {
    git(['tag', '-d', tag], { capture: true, allowFail: true });
    hotfixAbort(branch, home, `Сервер не принял ветку ${branch} и тег ${tag}: повторите команду.`);
  }
  git(['checkout', '-q', home]);
  process.stdout.write(
    `${pkg.name} ${version}: ветка ${branch} от main, коммитов исправления: ${shas.length}.\n` +
      'CI репозитория выпускает её в тестовый каталог. До следующего обычного выпуска в тестовом каталоге\n' +
      'версия без функций из dev.\n' +
      'После проверки: npx @coopenomics/app-kit hotfix-production\n',
  );
}

async function hotfixProduction(args) {
  const { checkReleaseGate, parseGiteaRemote, waitForRelease } = await import('../scripts/release-gate.mjs');
  if (git(['status', '--porcelain'], { capture: true })) fail('В рабочей копии есть незафиксированные правки: зафиксируйте их до выпуска.');
  git(['fetch', '-q', '--tags', '--prune', 'origin']);
  const branches = git(['branch', '-r', '--list', `origin/${HOTFIX_PREFIX}v*`], { capture: true })
    .split('\n').map((b) => b.trim().replace(/^origin\//, '')).filter(Boolean);
  if (branches.length === 0) fail('Ветки срочного исправления нет: сначала npx @coopenomics/app-kit hotfix <коммит>.');
  if (branches.length > 1) fail(`Веток срочного исправления несколько (${branches.join(', ')}): удалите лишние на сервере.`);
  const branch = branches[0];
  const tag = branch.slice(HOTFIX_PREFIX.length);
  const sha = git(['rev-parse', '--verify', `${tag}^{commit}`], { capture: true, allowFail: true });
  if (!sha) fail(`Тега ${tag} нет: ветка ${branch} создана не командой hotfix.`);
  const main = git(['rev-parse', '--verify', 'origin/main'], { capture: true });
  if (git(['merge-base', '--is-ancestor', main, sha], { capture: true, allowFail: true }) === null) {
    fail(`В main записаны коммиты после ${branch}: перемотка невозможна — повторите hotfix от текущей main.`);
  }
  const remoteUrl = git(['remote', 'get-url', 'origin'], { capture: true, allowFail: true }) || '';
  const remote = parseGiteaRemote(remoteUrl);
  const gate = checkReleaseGate({ remoteUrl, branch, sha });
  if (gate.warning) process.stderr.write(`${gate.warning}\n`);
  if (!gate.ok) fail(gate.message, 3);
  if (gate.run) process.stdout.write(`Ворота открыты: ${branch} release.yml #${gate.run.id} зелёный.\n`);
  // Исправление — в dev первым: если вливание не удалось, продакшн не тронут.
  const home = git(['branch', '--show-current'], { capture: true }) || git(['rev-parse', 'HEAD'], { capture: true });
  git(['checkout', '-q', 'dev']);
  git(['pull', '-q', '--ff-only', 'origin', 'dev']);
  if (git(['merge', '--no-ff', '--no-commit', '-q', sha], { capture: true, allowFail: true }) === null) {
    // dev и исправление меняют одну строку — версию в package.json: конфликт
    // есть всегда. package.json берётся из dev, версия — исправления: она
    // больше всех тегов. Конфликт в других файлах — вливание вручную.
    const conflicts = git(['diff', '--name-only', '--diff-filter=U'], { capture: true }).split('\n').filter(Boolean);
    if (conflicts.length !== 1 || conflicts[0] !== 'package.json') {
      git(['merge', '--abort'], { capture: true, allowFail: true });
      git(['checkout', '-q', home], { capture: true, allowFail: true });
      fail(`Исправление ${tag} не вливается в dev без конфликта (${conflicts.join(', ')}): влейте ${branch} в dev вручную и повторите команду.`, 1);
    }
    const devPkg = JSON.parse(git(['show', ':2:package.json'], { capture: true }));
    devPkg.version = tag.slice(1);
    writeFileSync('package.json', `${JSON.stringify(devPkg, null, 2)}\n`);
    git(['add', 'package.json']);
  }
  git(['commit', '-q', '--no-edit', '-m', `merge: срочное исправление ${tag} в dev`]);
  if (git(['push', '-q', '--atomic', 'origin', 'dev', `${sha}:refs/heads/main`, `:refs/heads/${branch}`], { allowFail: true }) === null) {
    git(['reset', '-q', '--hard', 'origin/dev'], { capture: true, allowFail: true });
    git(['checkout', '-q', home], { capture: true, allowFail: true });
    fail('Сервер не принял dev, main и удаление ветки исправления: повторите команду.', 1);
  }
  git(['checkout', '-q', home], { capture: true, allowFail: true });
  process.stdout.write(`main → ${tag} (${sha.slice(0, 9)}): CI выпускает исправление в боевой каталог. Исправление влито в dev, ветка ${branch} удалена.\n`);
  if (remote) process.stdout.write(`Конвейер: ${remote.baseUrl}/${remote.owner}/${remote.repo}/actions\n`);
  if (args.wait) {
    const waited = await waitForRelease({
      remoteUrl,
      branch: 'main',
      sha,
      onTick: (line) => process.stdout.write(`  ${line}\n`),
    });
    if (!waited.ok) fail(waited.message, 1);
    process.stdout.write(`✓ Выпуск main (${sha.slice(0, 9)}) в боевой каталог завершён: ${waited.run.html_url}\n`);
  }
}

// ── dev ───────────────────────────────────────────────────────────────────

/** Адрес ядра стенда по умолчанию — порт ядра на машине стенда. */
const DEFAULT_STAND = 'http://127.0.0.1:2998';

/**
 * Режим разработки (scripts/dev-mode.mjs): адрес ядра — `--stand`,
 * переменная APP_KIT_STAND либо порт ядра по умолчанию; секрет узла — из
 * переменной SERVER_SECRET (в терминал и в журнал не выводится).
 */
async function dev(args) {
  const { runDev } = await import('../scripts/dev-mode.mjs');
  const appDir = resolve(args.positional[0] ?? process.cwd());
  const stand = args.stand || (process.env.APP_KIT_STAND ?? '').replace(/\/+$/, '') || DEFAULT_STAND;
  const secret = process.env.SERVER_SECRET ?? '';
  if (!secret) fail('app-kit dev: задайте секрет узла стенда в переменной SERVER_SECRET (тот же, что у ядра стенда)');
  // Файлы сборки в папке исходников остаются владельцу папки.
  const user = typeof process.getuid === 'function' ? `${process.getuid()}:${process.getgid()}` : undefined;
  try {
    await runDev(appDir, { stand, secret, nodeImage: args.nodeImage || undefined, user, link: args.link });
  } catch (e) {
    fail(`app-kit dev: ${e instanceof Error ? e.message : String(e)}`, 1);
  }
}

const args = parseArgs(process.argv.slice(2));
const command = args.positional.shift();
if (command === 'create') create(args);
else if (command === 'example') example(args);
else if (command === 'publish') await publish(args);
else if (command === 'cut') await cut(args);
else if (command === 'sdk') await sdk(args);
else if (command === 'link') link(args);
else if (command === 'unlink') unlink();
else if (command === 'check') {
  // Храповик исходников приложения — тот же, что выпуск запускает до сборки образа.
  const r = spawnSync(process.execPath, [join(KIT, 'scripts', 'check-app-source.mjs'), process.cwd(), ...args.positional], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
else if (command === 'dev') await dev(args);
else if (command === 'testnet' || command === 'production') await promote(command, args);
else if (command === 'hotfix') hotfix(args);
else if (command === 'hotfix-production') await hotfixProduction(args);
else {
  process.stdout.write(`${usage()}\n`);
  process.exit(command && command !== 'help' ? 2 : 0);
}
