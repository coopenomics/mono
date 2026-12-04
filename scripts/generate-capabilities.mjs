#!/usr/bin/env node
/**
 * Возможности платформы для приложений каталога — один документ из кода
 * (решение владельца 03.12.2026, 487-43).
 *
 * Приложение каталога живёт вне ядра и получает от платформы три вида
 * возможностей: порты ядра для своего бэкенда, команды моста стола для своего
 * фронта в рамке и порты, которые оно само даёт ядру. Их число растёт с каждым
 * вынесенным расширением; описание, которое ведут руками, расходится с кодом
 * через месяц. Поэтому генератор собирает документ из тех мест, где
 * возможность объявлена, а описанием служит комментарий над объявлением.
 *
 * Источники:
 *  - порты ядра — `REMOTE_PORTS` (controller, apps-catalog-proxy);
 *  - письма приложений — `REMOTE_NOTIFICATION_WORKFLOWS`,
 *    `PACKAGE_NOTIFICATION_WORKFLOWS` и словарь `@coopenomics/notifications`;
 *  - данные снятых расширений — `LEGACY_EXTENSION_DATA`;
 *  - порты приложений для ядра — константы `*_APP_PORT_NAME` в innercoop;
 *  - команды моста — `BRIDGE_METHODS` стола и методы клиента `FrameBridge`
 *    в ui-kit; события — перечень `BridgeEvent`.
 *
 * Гейт (`--check`) падает, если документ устарел, если у порта, команды или
 * события нет описания, если команду стол исполняет, а клиента в ui-kit у неё
 * нет (и наоборот), если тексты прав в согласии председателя на столе
 * (словарь `catalogApp.rights`, по нему `coreRights.ts` узнаёт порт) расходятся
 * с перечнем ядра.
 *
 * Запуск:
 *   node scripts/generate-capabilities.mjs           записать документ
 *   node scripts/generate-capabilities.mjs --check   проверить, что документ актуален
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = (...parts) => join(REPO_ROOT, ...parts);

const CATALOG_DIR = at('components/controller/src/extensions/apps-catalog-proxy/application/services');
const REMOTE_PORTS_FILE = join(CATALOG_DIR, 'remote-ports.catalog.ts');
const LEGACY_DATA_FILE = join(CATALOG_DIR, 'legacy-data.catalog.ts');
const CONTROLLER_SRC = at('components/controller/src');
const INNERCOOP_SRC = at('components/innercoop/src');
const WORKFLOWS_INDEX = at('components/notifications/src/workflows/index.ts');
const NOTIFICATIONS_RU = at('components/notifications/src/i18n/ru.json');
const DESK_BRIDGE = at('components/desktop/src/widgets/IsolatedAppFrame/model/bridge.ts');
const CLIENT_BRIDGE = at('components/ui-kit/src/lib/frameBridge.ts');
const DESK_RIGHTS_RU = at('components/desktop/src/shared/i18n/locales/ru/catalogApp.json');
const OUTPUT = at('components/docs/docs/new/installation/dev/capabilities.md');
const REPO_URL = 'https://github.com/coopenomics/mono/blob/dev';

/** Ошибки полноты: без описания возможность в документ не попадает молча. */
const problems = [];

// ── Разбор исходников ─────────────────────────────────────────────────────

const sources = new Map();

/**
 * Порт без методов: поток событий (`events.*`) либо право рамки приложения
 * (`maps.yandex` — домены службы и ключ в рамке, бэкенд его не вызывает).
 */
function noMethods(name) {
  return name.startsWith('events.')
    ? { short: '— (право читать поток)', long: 'нет — порт даёт право читать поток событий' }
    : { short: '— (право рамки)', long: 'нет — порт даёт право окну приложения, бэкенд его не вызывает' };
}

function source(file) {
  if (!sources.has(file)) sources.set(file, ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true));
  return sources.get(file);
}

/** Объявление константы верхнего уровня по имени. */
function constInit(file, name) {
  const sf = source(file);
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === name) return { node: unwrap(decl.initializer), statement };
    }
  }
  return null;
}

/** Выражение без `as const` и скобок. */
function unwrap(node) {
  let current = node;
  while (current && (ts.isAsExpression(current) || ts.isParenthesizedExpression(current) || ts.isSatisfiesExpression?.(current))) current = current.expression;
  return current;
}

/** Текст комментария: без разметки JSDoc, абзацы через пустую строку, `{@link X}` — `X`. */
function cleanComment(raw) {
  const isDoc = raw.startsWith('/**');
  const body = isDoc
    ? raw
        .replace(/^\/\*\*/, '')
        .replace(/\*\/$/, '')
        .split('\n')
        .map((line) => line.replace(/^\s*\* ?/, ''))
    : raw.split('\n').map((line) => line.replace(/^\s*\/\/ ?/, ''));
  const paragraphs = [];
  let current = [];
  for (const line of body) {
    if (line.trim() === '') {
      if (current.length) paragraphs.push(current);
      current = [];
    } else current.push(line);
  }
  if (current.length) paragraphs.push(current);
  return paragraphs
    .map((lines) => {
      // Список в комментарии остаётся списком: строка с «- » начинает пункт.
      const out = [];
      for (const line of lines) {
        const item = line.match(/^\s*-\s+(.*)$/);
        if (item) out.push(`- ${item[1].trim()}`);
        else if (out.length && out[out.length - 1].startsWith('- ')) out[out.length - 1] += ` ${line.trim()}`;
        else out.push(line.trim());
      }
      return out.join(out.some((line) => line.startsWith('- ')) ? '\n' : ' ');
    })
    .join('\n\n')
    .replace(/\{@link\s+([^}\s]+)\s*\}/g, '`$1`')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Комментарий над узлом: последний JSDoc либо подряд идущие строки `//`.
 * Пустой строкой — описания нет.
 */
function leadingComment(node) {
  const sf = node.getSourceFile();
  const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart()) ?? [];
  if (!ranges.length) return '';
  const last = ranges[ranges.length - 1];
  const lastText = sf.text.slice(last.pos, last.end);
  if (lastText.startsWith('/*')) return cleanComment(lastText);
  const lines = [];
  for (let i = ranges.length - 1; i >= 0; i -= 1) {
    const text = sf.text.slice(ranges[i].pos, ranges[i].end);
    if (!text.startsWith('//')) break;
    lines.unshift(text);
  }
  return cleanComment(lines.join('\n'));
}

/** Первое предложение описания — для сводной таблицы. */
function firstSentence(text) {
  const flat = text.replace(/\n+/g, ' ').trim();
  return (flat.split(/(?<=[.!?])\s+(?=[А-ЯЁA-Z«(`])/)[0] ?? flat).trim();
}

/** Строки массива-литерала; имя константы ищется в файле и его импортах. */
function stringsOf(node, file) {
  const value = unwrap(node);
  if (ts.isArrayLiteralExpression(value)) {
    return value.elements.map((el) => (ts.isStringLiteralLike(el) ? el.text : el.getText()));
  }
  if (ts.isIdentifier(value)) {
    const local = constInit(file, value.text);
    if (local) return stringsOf(local.node, file);
    const imported = importedFile(file, value.text);
    if (imported) {
      const found = constInit(imported, value.text);
      if (found) return stringsOf(found.node, imported);
    }
  }
  return [`(не разобрано: ${value.getText()})`];
}

/** Файл, из которого импортировано имя (относительный импорт `.ts`). */
function importedFile(file, name) {
  for (const statement of source(file).statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause?.namedBindings) continue;
    const bindings = statement.importClause.namedBindings;
    if (!ts.isNamedImports(bindings) || !bindings.elements.some((el) => el.name.text === name)) continue;
    const spec = statement.moduleSpecifier.text;
    if (!spec.startsWith('.')) return null;
    return resolve(dirname(file), `${spec}.ts`);
  }
  return null;
}

/** Имя свойства объекта-литерала. */
function propName(prop) {
  return ts.isStringLiteralLike(prop.name) || ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText();
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== 'node_modules' && name !== 'dist') walk(full, out);
    } else if (name.endsWith('.ts') && !name.endsWith('.d.ts') && !/\.(test|spec)\.ts$/.test(name)) out.push(full);
  }
  return out;
}

const rel = (file) => relative(REPO_ROOT, file);

// ── Порты ядра для бэкенда приложения ─────────────────────────────────────

/**
 * Свойства объекта-литерала вместе с файлом, где они записаны. Развёртка
 * `...ИМЯ` берёт свойства константы из того же файла либо из импорта (487-46:
 * порты «Стола заказов» лежат в своём файле).
 */
function literalProps(node, file) {
  return node.properties.flatMap((prop) => {
    if (!ts.isSpreadAssignment(prop)) return [{ prop, file }];
    const target = unwrap(prop.expression);
    if (ts.isIdentifier(target)) {
      const local = constInit(file, target.text);
      if (local && ts.isObjectLiteralExpression(local.node)) return literalProps(local.node, file);
      const imported = importedFile(file, target.text);
      const found = imported ? constInit(imported, target.text) : null;
      if (found && ts.isObjectLiteralExpression(found.node)) return literalProps(found.node, imported);
    }
    problems.push(`развёртка «${prop.getText()}» в ${rel(file)} не разобрана`);
    return [];
  });
}

function remotePorts() {
  const found = constInit(REMOTE_PORTS_FILE, 'REMOTE_PORTS');
  return literalProps(found.node, REMOTE_PORTS_FILE).map(({ prop, file }) => {
    const name = propName(prop);
    const description = leadingComment(prop);
    if (!description) problems.push(`порт ядра «${name}» без описания — комментарий над ключом в ${rel(file)}`);
    return { name, methods: stringsOf(prop.initializer, file), description };
  });
}

/** Право просить подпись пайщика: в заявке рядом с портами, исполняет его стол. */
function memberTransact() {
  const found = constInit(REMOTE_PORTS_FILE, 'MEMBER_TRANSACT_PORT');
  const description = leadingComment(found.statement);
  if (!description) problems.push(`право MEMBER_TRANSACT_PORT без описания в ${rel(REMOTE_PORTS_FILE)}`);
  return { name: found.node.text, description };
}

/**
 * Согласие председателя на столе: каждый порт перечня ядра стол знает и
 * называет словами. Незнакомый столу порт председатель видит с пометкой
 * «Незнакомый порт» — так 03.12.2026 выглядел `branchCard` при установке
 * «Кооперативного участка».
 */
function checkDeskRights(portNames, rightName) {
  // Стол узнаёт порт по тексту в словаре (`coreRights.ts`, `te`): своего списка
  // портов у стола нет, перечень ядра — единственный. Сверяются листья словаря.
  const rights = JSON.parse(readFileSync(DESK_RIGHTS_RU, 'utf8')).catalogApp.rights;
  const leaves = (tree, prefix = '') =>
    Object.entries(tree ?? {}).flatMap(([key, value]) =>
      typeof value === 'string' ? [prefix + key] : leaves(value, `${prefix}${key}.`),
    );
  const expected = [...portNames, rightName];
  for (const group of ['port', 'portText']) {
    const desk = leaves(rights[group]);
    for (const name of expected) {
      if (!desk.includes(name)) problems.push(`нет текста catalogApp.rights.${group}.${name} в ${rel(DESK_RIGHTS_RU)} — стол покажет порт как незнакомый`);
    }
    for (const name of desk) {
      if (!expected.includes(name)) problems.push(`текст catalogApp.rights.${group}.${name} в ${rel(DESK_RIGHTS_RU)} — порта нет в перечне ядра`);
    }
  }
}

// ── Письма ───────────────────────────────────────────────────────────────

const notificationsRu = JSON.parse(readFileSync(NOTIFICATIONS_RU, 'utf8'));

/** `Workflows.X.id` → идентификатор и название сценария из словаря уведомлений. */
function workflow(expr) {
  const alias = expr.getText().match(/^Workflows\.(\w+)\.id$/)?.[1];
  if (!alias) return { id: expr.getText(), title: '' };
  const index = source(WORKFLOWS_INDEX);
  let dir = null;
  for (const statement of index.statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamespaceExport(statement.exportClause) && statement.exportClause.name.text === alias) {
      dir = statement.moduleSpecifier.text;
    }
  }
  if (!dir) return { id: alias, title: '' };
  const text = readFileSync(resolve(dirname(WORKFLOWS_INDEX), dir, 'index.ts'), 'utf8');
  const id = text.match(/export const id = '([^']+)'/)?.[1] ?? alias;
  const key = text.match(/export const name = nt\('([^']+)'\)/)?.[1];
  const title = key ? key.split('.').reduce((node, part) => node?.[part], notificationsRu) : '';
  return { id, title: typeof title === 'string' ? title : '' };
}

function setItems(node) {
  const value = unwrap(node);
  if (ts.isNewExpression(value) && value.arguments?.length) return unwrap(value.arguments[0]).elements.map(workflow);
  return [];
}

function notificationWorkflows() {
  const common = setItems(constInit(REMOTE_PORTS_FILE, 'REMOTE_NOTIFICATION_WORKFLOWS').node);
  const perPackage = constInit(REMOTE_PORTS_FILE, 'PACKAGE_NOTIFICATION_WORKFLOWS').node.properties.map((prop) => ({
    packageId: propName(prop),
    workflows: setItems(prop.initializer),
  }));
  return { common, perPackage };
}

// ── Данные снятых расширений ──────────────────────────────────────────────

function legacyData() {
  const found = constInit(LEGACY_DATA_FILE, 'LEGACY_EXTENSION_DATA');
  return found.node.properties.map((prop) => {
    const fields = Object.fromEntries(unwrap(prop.initializer).properties.map((field) => [propName(field), field.initializer]));
    return {
      name: propName(prop),
      description: leadingComment(prop),
      heirs: stringsOf(fields.heirs, LEGACY_DATA_FILE),
      tables: stringsOf(fields.tables, LEGACY_DATA_FILE),
    };
  });
}

// ── Порты приложений для ядра ─────────────────────────────────────────────

function appPorts() {
  const controllerFiles = walk(CONTROLLER_SRC).map((file) => ({ file, text: readFileSync(file, 'utf8') }));
  const result = [];
  for (const file of walk(INNERCOOP_SRC)) {
    const sf = source(file);
    for (const statement of sf.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const decl of statement.declarationList.declarations) {
        const constName = ts.isIdentifier(decl.name) ? decl.name.text : '';
        if (!constName.endsWith('_APP_PORT_NAME') || !decl.initializer || !ts.isStringLiteralLike(decl.initializer)) continue;
        const description = leadingComment(statement);
        if (!description) problems.push(`порт приложения «${decl.initializer.text}» без описания — комментарий над ${constName} в ${rel(file)}`);
        const contract = portInterface(sf);
        const methods = contract ? contract.members.filter((m) => m.name).map((m) => m.name.getText()) : [];
        if (!methods.length) problems.push(`порт приложения «${decl.initializer.text}»: в ${rel(file)} нет интерфейса I…AppPort / I…Port с методами`);
        // Адаптер ядра зовёт порт по имени; потребители в ядре берут адаптер
        // по DI-токену порта (`Symbol.for`) из того же файла innercoop.
        const adapters = controllerFiles.filter(({ text }) => text.includes(constName)).map(({ file: f }) => rel(f));
        const tokens = diTokens(sf);
        const consumers = controllerFiles
          .filter(({ file: f, text }) => !f.endsWith('innercoop-bridge.module.ts') && !f.endsWith('.ports.ts') && !adapters.includes(rel(f)))
          .filter(({ text }) => tokens.some((token) => new RegExp(`\\b${token}\\b`).test(text)))
          .map(({ file: f }) => rel(f));
        result.push({ name: decl.initializer.text, constName, description, methods, contract: contract?.name.text ?? '', file: rel(file), adapters, consumers });
      }
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

/** Имена DI-токенов порта в файле: константы `… = Symbol.for(…)`. */
function diTokens(sf) {
  const names = [];
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.initializer?.getText().startsWith('Symbol.for(')) names.push(decl.name.text);
    }
  }
  return names;
}

/** Интерфейс порта в файле: сначала `I…AppPort`, затем первый `I…Port`. */
function portInterface(sf) {
  const interfaces = sf.statements.filter(ts.isInterfaceDeclaration);
  return interfaces.find((i) => /^I\w+AppPort$/.test(i.name.text)) ?? interfaces.find((i) => /^I\w+(Port|Hook)$/.test(i.name.text)) ?? null;
}

// ── Мост рамки ───────────────────────────────────────────────────────────

function bridge() {
  const deskMethods = stringsOf(constInit(DESK_BRIDGE, 'BRIDGE_METHODS').node, DESK_BRIDGE);
  const client = source(CLIENT_BRIDGE).statements.find((s) => ts.isClassDeclaration(s) && s.name?.text === 'FrameBridge');
  const clientMethods = new Map();
  const eventPayloads = new Map();
  for (const member of client.members) {
    if (!ts.isMethodDeclaration(member) || !member.name) continue;
    const name = member.name.getText();
    const modifiers = ts.getCombinedModifierFlags(member);
    if (modifiers & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) continue;
    if (name === 'on') {
      // Перегрузки `on`: имя события и вид данных в обработчике.
      const [event, handler] = member.parameters;
      const literal = event?.type && ts.isLiteralTypeNode(event.type) ? event.type.literal.text : null;
      if (literal && handler?.type) eventPayloads.set(literal, handler.type.getText());
      continue;
    }
    const params = member.parameters.map((p) => p.getText()).join(', ');
    const generics = member.typeParameters?.length ? `<${member.typeParameters.map((t) => t.getText()).join(', ')}>` : '';
    const returns = member.type ? member.type.getText() : 'Promise<unknown>';
    clientMethods.set(name, { signature: `${name}${generics}(${params}): ${returns}`, description: leadingComment(member) });
  }
  const commands = deskMethods.map((name) => {
    const method = clientMethods.get(name);
    if (!method) problems.push(`команду моста «${name}» стол исполняет, а метода у клиента FrameBridge нет (${rel(CLIENT_BRIDGE)})`);
    else if (!method.description) problems.push(`метод FrameBridge.${name} без описания (${rel(CLIENT_BRIDGE)})`);
    return { name, signature: method?.signature ?? '', description: method?.description ?? '' };
  });
  for (const name of clientMethods.keys()) {
    if (!deskMethods.includes(name)) problems.push(`метод FrameBridge.${name} есть у клиента, а стол такой команды не исполняет (BRIDGE_METHODS в ${rel(DESK_BRIDGE)})`);
  }
  const enumDecl = source(DESK_BRIDGE).statements.find((s) => ts.isEnumDeclaration(s) && s.name.text === 'BridgeEvent');
  const events = enumDecl.members.map((member) => {
    const name = member.initializer && ts.isStringLiteralLike(member.initializer) ? member.initializer.text : member.name.getText();
    const description = leadingComment(member);
    if (!description) problems.push(`событие моста «${name}» без описания (BridgeEvent в ${rel(DESK_BRIDGE)})`);
    if (!eventPayloads.has(name)) problems.push(`событие моста «${name}»: у клиента FrameBridge нет перегрузки on('${name}', …)`);
    return { name, description, payload: eventPayloads.get(name) ?? '' };
  });
  return { commands, events };
}

// ── Документ ─────────────────────────────────────────────────────────────

/** Ячейка таблицы: одна строка, без вертикальной черты. */
const cell = (text) => text.replace(/\n+/g, ' ').replace(/\|/g, '\\|');
const codes = (items) => items.map((item) => `\`${item}\``).join(', ');
/** Ссылка на файл репозитория (ветка dev). */
const link = (file) => `[${file.split('/').pop()}](${REPO_URL}/${file})`;
/** Якорь заголовка: латиница, цифры и дефисы. */
const anchor = (prefix, name) => `${prefix}-${name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()}`;

function render() {
  const ports = remotePorts();
  const transactRight = memberTransact();
  checkDeskRights(ports.map((p) => p.name), transactRight.name);
  const mail = notificationWorkflows();
  const legacy = legacyData();
  const provided = appPorts();
  const { commands, events } = bridge();
  const out = [];
  const push = (...lines) => out.push(...lines);

  push(
    '# Возможности платформы для приложений',
    '',
    '<!-- Страница собрана из кода командой `node scripts/generate-capabilities.mjs`. Руками не править: описание каждой возможности — комментарий над её объявлением, ссылки на файлы стоят в разделах. Гейт `pnpm check` сверяет страницу с кодом. -->',
    '',
    'Приложение каталога работает вне ядра кооператива: бэкенд — в своём контейнере, фронт — в изолированной рамке стола. Возможности платформы приложение получает тремя путями.',
    '',
    `- **Порты ядра** — вызовы бэкенда приложения к ядру узла по сети: документы, реквизиты, письма, цепь. Приложение перечисляет порты в манифесте (\`coopenomics.ports\`), председатель кооператива разрешает их при установке.`,
    `- **Команды моста** — просьбы фронта в рамке к столу: подпись документа, переход по страницам, кнопки шапки, сохранение файла. Фронт зовёт их методами клиента \`FrameBridge\` из \`@coopenomics/ui-kit\`.`,
    `- **Порты приложения** — обратное направление: приложение объявляет порт в манифесте (\`coopenomics.provides\`), ядро зовёт его через посредника портов оркестратора.`,
    '',
    'Генератор собирает страницу из кода при каждом изменении: новую возможность страница показывает вместе с кодом. Описание возможности — комментарий над её объявлением в исходнике; ссылка на исходник стоит в каждом разделе.',
    '',
    `Порядок выноса расширения из ядра в приложение описывает [APP-GUIDE.md](${REPO_URL}/components/app-kit/APP-GUIDE.md). Порты внутри процесса ядра (для расширений, которые пока работают в ядре) — [PORTS.md](${REPO_URL}/components/innercoop/PORTS.md).`,
    '',
  );

  push(
    '## Порты ядра для бэкенда приложения',
    '',
    `Вызов — \`POST /v1/internal/ports/<порт>/<метод>\` через \`@coopenomics/extension-sdk\`. Ядро исполняет только методы из перечня ниже и только для приложения, которому председатель разрешил порт. Источник: ${link(rel(REMOTE_PORTS_FILE))}, ключ \`REMOTE_PORTS\`.`,
    '',
    '| Порт | Методы | Назначение |',
    '|---|---|---|',
    ...ports.map((p) => `| [\`${p.name}\`](#${anchor('port', p.name)}) | ${p.methods.length ? codes(p.methods) : noMethods(p.name).short} | ${cell(firstSentence(p.description))} |`),
    `| \`${transactRight.name}\` | — (право команды моста [\`transact\`](#${anchor('bridge', 'transact')})) | ${cell(transactRight.description)} |`,
    '',
  );
  for (const p of ports) {
    push(`### \`${p.name}\` { #${anchor('port', p.name)} }`, '', `Методы: ${p.methods.length ? codes(p.methods) : noMethods(p.name).long}.`, '', p.description, '');
    if (p.name.startsWith('legacyData.')) {
      const entry = legacy.find((item) => `legacyData.${item.name}` === p.name);
      if (entry) push(`Наследник: ${codes(entry.heirs)}. Таблицы: ${codes(entry.tables)}.`, '');
    }
  }

  push(
    '## Письма приложений',
    '',
    `Письмо пайщику приложение отправляет портом \`notification\` по сценарию из этого перечня. Служебные сценарии ядра (вход, подписи, решения совета) приложению закрыты. Источник: ${link(rel(REMOTE_PORTS_FILE))}, ключи \`REMOTE_NOTIFICATION_WORKFLOWS\` и \`PACKAGE_NOTIFICATION_WORKFLOWS\`.`,
    '',
    '| Сценарий | Название | Кому открыт |',
    '|---|---|---|',
    ...mail.common.map((w) => `| \`${w.id}\` | ${cell(w.title)} | любому приложению с портом \`notification\` |`),
    ...mail.perPackage.flatMap((pkg) => pkg.workflows.map((w) => `| \`${w.id}\` | ${cell(w.title)} | \`${pkg.packageId}\` |`)),
    '',
  );

  push(
    '## Данные снятых расширений',
    '',
    `Расширение, вынесенное из ядра, оставляет таблицы в базе кооператива. Приложение-наследник забирает их портом \`legacyData.<расширение>\` при первом запуске. Наследника называет ядро: пакет вне перечня получает отказ даже с согласием председателя. Источник: ${link(rel(LEGACY_DATA_FILE))}.`,
    '',
    '| Порт | Наследник | Таблицы | Что это |',
    '|---|---|---|---|',
    ...legacy.map((item) => `| \`legacyData.${item.name}\` | ${codes(item.heirs)} | ${codes(item.tables)} | ${cell(firstSentence(item.description))} |`),
    '',
  );

  push(
    '## Порты приложений для ядра',
    '',
    'Приложение объявляет порт в манифесте (`coopenomics.provides`) с методами из контракта, ядро зовёт его через посредника портов оркестратора. Нет приложения — ядро работает без порта по правилу, описанному у порта. Контракт и имя порта лежат в `@coopenomics/innercoop`.',
    '',
    '| Порт | Методы | Кто в ядре пользуется | Назначение |',
    '|---|---|---|---|',
    ...provided.map((p) => `| [\`${p.name}\`](#${anchor('provides', p.name)}) | ${codes(p.methods)} | ${(p.consumers.length ? p.consumers : p.adapters).map((f) => link(f)).join(', ') || '—'} | ${cell(firstSentence(p.description))} |`),
    '',
  );
  for (const p of provided) {
    push(
      `### \`${p.name}\` { #${anchor('provides', p.name)} }`,
      '',
      `Контракт: \`${p.contract}\` в ${link(p.file)}. Методы: ${codes(p.methods)}.`,
      '',
      p.description,
      '',
      `Адаптер ядра: ${p.adapters.map((f) => link(f)).join(', ') || '—'}. Пользуются в ядре: ${p.consumers.map((f) => link(f)).join(', ') || 'только адаптер'}.`,
      '',
    );
  }

  push(
    '## Команды моста рамки',
    '',
    `Фронт приложения работает в рамке без сети, токена и памяти стола. Со столом он говорит командами моста: \`const bridge = new FrameBridge()\` из \`@coopenomics/ui-kit\`. Стол исполняет только эти команды; параметры он проверяет сам. Источники: клиент ${link(rel(CLIENT_BRIDGE))}, сторона стола ${link(rel(DESK_BRIDGE))}.`,
    '',
    '| Команда | Назначение |',
    '|---|---|',
    ...commands.map((c) => `| [\`${c.name}\`](#${anchor('bridge', c.name)}) | ${cell(firstSentence(c.description))} |`),
    '',
  );
  for (const c of commands) {
    push(`### \`${c.name}\` { #${anchor('bridge', c.name)} }`, '', '```ts', `bridge.${c.signature}`, '```', '', c.description, '');
  }

  push(
    '## События стола для рамки',
    '',
    'Стол сообщает рамке о событиях; приложение подписывается методом `bridge.on(<событие>, обработчик)` и получает функцию отписки.',
    '',
    '| Событие | Данные | Когда |',
    '|---|---|---|',
    ...events.map((e) => `| \`${e.name}\` | \`${cell(e.payload)}\` | ${cell(e.description)} |`),
    '',
  );

  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

// ── Запуск ───────────────────────────────────────────────────────────────

const text = render();
// Сайт собирает mkdocs с плагином macros: двойные фигурные скобки в тексте он принял бы за шаблон.
if (/\{[{%#]/.test(text)) problems.push('в тексте документа есть «{{», «{%» или «{#» — их примет за шаблон плагин macros сайта');

const check = process.argv.includes('--check');
if (problems.length) {
  console.error('Возможности платформы: описание неполное');
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  process.exit(1);
}
if (check) {
  let current = '';
  try {
    current = readFileSync(OUTPUT, 'utf8');
  } catch {
    // Документа ещё нет — он устарел.
  }
  if (current !== text) {
    console.error(`Возможности платформы: ${rel(OUTPUT)} расходится с кодом.`);
    console.error('  Пересобрать: node scripts/generate-capabilities.mjs');
    process.exit(1);
  }
  console.log(`Возможности платформы: документ актуален (${rel(OUTPUT)})`);
} else {
  writeFileSync(OUTPUT, text);
  console.log(`Возможности платформы: записано ${rel(OUTPUT)}`);
}
