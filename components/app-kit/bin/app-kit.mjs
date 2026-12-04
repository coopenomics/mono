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
 * Запуск из чекаута mono (`components/app-kit/bin/app-kit.mjs`, команда
 * `app-kit` по ссылке): каркас получает SDK приложений из того же чекаута —
 * пакеты extension-sdk и innercoop упаковываются в backend/vendor. Так набор
 * работает до выпуска SDK в npm. Переменная APP_KIT_SDK=npm отключает это.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Пакеты SDK приложений, которые каркас берёт из чекаута mono рядом с набором. */
const LOCAL_SDK_PACKAGES = [
  { name: '@coopenomics/extension-sdk', dir: 'extension-sdk' },
  { name: '@coopenomics/innercoop', dir: 'innercoop' },
  // Словарь SDK (тексты отказов AppError) — зависимость extension-sdk.
  { name: '@coopenomics/i18n', dir: 'i18n' },
];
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
    'Выпуск по веткам (CI репозитория выпускает в каталог контура ветки):',
    '  npx @coopenomics/app-kit cut [patch|minor|major|X.Y.Z]   версия и тег на dev',
    '  npx @coopenomics/app-kit testnet                         dev → testnet: тестовый каталог',
    '  npx @coopenomics/app-kit production                      testnet → main: боевой каталог',
    '',
    'Команды с подставленными именем и адресом каталога показывает стол разработчика,',
    'страница «Выпуск из терминала».',
  ].join('\n');
}

/** Позиционные аргументы и `--catalog <адрес>` / `--catalog=<адрес>`. */
function parseArgs(argv) {
  const positional = [];
  let catalog = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--catalog') catalog = argv[(i += 1)] ?? '';
    else if (arg.startsWith('--catalog=')) catalog = arg.slice('--catalog='.length);
    else if (arg === '--help' || arg === '-h') positional.unshift('help');
    else positional.push(arg);
  }
  return { positional, catalog: catalog.replace(/\/+$/, '') };
}

// ── create ────────────────────────────────────────────────────────────────

/**
 * Набор запущен из чекаута mono: рядом лежат собранные пакеты SDK. Каркас из
 * npm-пакета набора их не видит и берёт SDK из npm.
 */
function localSdkDirs() {
  if (process.env.APP_KIT_SDK === 'npm') return null;
  const components = resolve(KIT, '..');
  const dirs = LOCAL_SDK_PACKAGES.map((pkg) => ({ ...pkg, path: join(components, pkg.dir) }));
  const ready = dirs.every((pkg) => existsSync(join(pkg.path, 'package.json')) && existsSync(join(pkg.path, 'dist')));
  return ready ? dirs : null;
}

/**
 * Упаковать SDK из чекаута в backend/vendor и указать на архивы в зависимостях
 * бэкенда. Упаковывает pnpm: он подставляет версии вместо `workspace:*`.
 * Пакеты SDK зависят друг от друга (extension-sdk → i18n), поэтому архивы
 * закрепляются и в `pnpm.overrides`: вложенная зависимость берётся из vendor,
 * а не из npm, где версии чекаута ещё нет.
 */
function vendorLocalSdk(dest, dirs) {
  const vendor = join(dest, 'backend', 'vendor');
  const backendFile = join(dest, 'backend', 'package.json');
  const backend = JSON.parse(readFileSync(backendFile, 'utf8'));
  const overrides = {};
  for (const pkg of dirs) {
    const packed = spawnSync('pnpm', ['pack', '--pack-destination', vendor], { cwd: pkg.path, encoding: 'utf8' });
    const file = (packed.stdout ?? '').trim().split('\n').pop()?.split('/').pop();
    if (packed.status !== 0 || !file) fail(`Не упакован ${pkg.name} из ${pkg.path}: ${packed.stderr ?? ''}`.trim(), 1);
    if (backend.dependencies[pkg.name]) backend.dependencies[pkg.name] = `file:./vendor/${file}`;
    overrides[pkg.name] = `file:./vendor/${file}`;
  }
  backend.pnpm = { ...(backend.pnpm ?? {}), overrides: { ...(backend.pnpm?.overrides ?? {}), ...overrides } };
  writeFileSync(backendFile, `${JSON.stringify(backend, null, 2)}\n`);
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

function writeManifest(dest, { scope, name, title, catalog }) {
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
  pkg.catalog.workspaces = [name];
  pkg.catalog.publisher = { ...(pkg.catalog.publisher ?? {}), coopname: scope };
  if (catalog) pkg.catalog.url = catalog;
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);

  // Бэкенд берёт SDK приложений той же версии, что и набор.
  const backendFile = join(dest, 'backend', 'package.json');
  const backend = readFileSync(backendFile, 'utf8').replaceAll('__APP_KIT_SDK_VERSION__', KIT_VERSION);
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

/** Каркас приложения из шаблона: имена, манифест, README, SDK из чекаута. */
function scaffold(dest, { scope, name, pascal, title, catalog }) {
  if (existsSync(dest)) fail(`Папка ${dest} уже существует — удалите её или выберите другое имя.`, 1);
  cpSync(join(KIT, 'template'), dest, { recursive: true });
  renameSources(dest, scope, name, pascal);
  writeManifest(dest, { scope, name, title, catalog });
  writeReadme(dest, { scope, name, title });
  const sdkDirs = localSdkDirs();
  if (sdkDirs) vendorLocalSdk(dest, sdkDirs);
  return sdkDirs;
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
  const sdkDirs = scaffold(dest, { scope, name, pascal, title, catalog });

  process.stdout.write(
    [
      `Каркас:  ${dest}`,
      `Пакет:   @${scope}/${name} 0.1.0`,
      `Каталог: ${catalog || 'не задан — укажите --catalog при выпуске'}`,
      `SDK:     ${sdkDirs ? `из чекаута mono (${resolve(KIT, '..')})` : `npm ${KIT_VERSION}`}`,
      '',
      'Выпуск:',
      `  cd ${name}`,
      `  ${sdkDirs ? 'app-kit' : 'npx @coopenomics/app-kit'} publish`,
      '',
    ].join('\n'),
  );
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

/** Версия и тег на dev: один коммит «release: vX.Y.Z», его потом перематывают вверх. */
function cut(args) {
  if (!existsSync('package.json')) fail('Нет package.json: запустите команду из папки приложения.');
  const branch = git(['branch', '--show-current'], { capture: true });
  if (branch !== 'dev') fail(`Версию поднимают на ветке dev, сейчас — ${branch || 'отсоединённый HEAD'}.`);
  if (git(['status', '--porcelain'], { capture: true })) fail('В рабочей копии есть незафиксированные правки: зафиксируйте их до выпуска.');
  git(['pull', '-q', '--ff-only', 'origin', 'dev']);
  git(['fetch', '--tags', 'origin']);

  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const version = nextVersion(pkg.version, args.positional[0] ?? 'patch');
  const tag = `v${version}`;
  if (git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { capture: true, allowFail: true })) {
    fail(`Тег ${tag} уже есть: выберите другую версию.`);
  }
  pkg.version = version;
  writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
  git(['add', 'package.json']);
  git(['commit', '-q', '-m', `release: ${tag}`]);
  git(['tag', '-a', tag, '-m', `${pkg.name} ${version}`]);
  git(['push', '-q', 'origin', 'dev', tag]);
  process.stdout.write(`${pkg.name} ${version}: коммит и тег ${tag} на dev.\nДальше: npx @coopenomics/app-kit testnet\n`);
}

/**
 * Перемотка ветки контура: testnet — к последнему тегу выпуска на dev (не к
 * голове dev: невыпущенные коммиты в каталог не попадают), main — к testnet.
 * Пуш без --force: разошедшуюся ветку сервер не перепишет.
 */
function promote(command) {
  const source = RELEASE_BRANCHES[command];
  const target = TARGET_BRANCH[command];
  git(['fetch', '-q', '--tags', 'origin']);
  const from = command === 'testnet'
    ? git(['describe', '--tags', '--abbrev=0', '--match', 'v*', `origin/${source}`], { capture: true, allowFail: true })
    : `origin/${source}`;
  if (!from) fail('На dev нет тега выпуска: сначала npx @coopenomics/app-kit cut.');
  const sha = git(['rev-parse', '--verify', `${from}^{commit}`], { capture: true });
  const current = git(['rev-parse', '--verify', '--quiet', `origin/${target}`], { capture: true, allowFail: true });
  if (current === sha) {
    process.stdout.write(`${target} уже на ${from}: выпускать нечего.\n`);
    return;
  }
  if (current && git(['merge-base', '--is-ancestor', current, sha], { capture: true, allowFail: true }) === null) {
    fail(`Ветка ${target} разошлась с ${from}: в ней есть коммиты, которых нет в ${source}. Перемотка невозможна.`);
  }
  git(['push', '-q', 'origin', `${sha}:refs/heads/${target}`]);
  const catalog = target === 'main' ? 'боевой каталог' : 'тестовый каталог';
  process.stdout.write(`${target} → ${from} (${sha.slice(0, 9)}). CI репозитория выпускает приложение в ${catalog}.\n`);
  if (command === 'testnet') process.stdout.write('После проверки на тестовом контуре: npx @coopenomics/app-kit production\n');
}

const args = parseArgs(process.argv.slice(2));
const command = args.positional.shift();
if (command === 'create') create(args);
else if (command === 'example') example(args);
else if (command === 'publish') await publish(args);
else if (command === 'cut') cut(args);
else if (command === 'check') {
  // Храповик исходников приложения — тот же, что выпуск запускает до сборки образа.
  const r = spawnSync(process.execPath, [join(KIT, 'scripts', 'check-app-source.mjs'), process.cwd(), ...args], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
else if (command === 'testnet' || command === 'production') promote(command);
else {
  process.stdout.write(`${usage()}\n`);
  process.exit(command && command !== 'help' ? 2 : 0);
}
