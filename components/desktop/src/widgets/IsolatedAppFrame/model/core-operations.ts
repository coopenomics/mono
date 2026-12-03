/**
 * Операции ядра для рамки приложения (03.12.2026, 487-46).
 *
 * Стол «Стола заказов» встраивал части ядра: пополнение кошелька, проверку
 * личности, доверенных лиц участка, одобрения председателя, расходы. В рамке
 * они остаются теми же запросами ядра. Токен приложения ядро для своих
 * операций не принимает, поэтому запрос выполняет стол токеном пайщика —
 * только операции из перечня `coreOperations` описателя пакета. Пакет проходит
 * модерацию каталога, перечень сверен по sha256 вместе с файлом фронта.
 *
 * Права пайщика проверяет ядро, как для запроса самого стола: рамка получает
 * не больше, чем пайщик может сделать на столе.
 *
 * Разбор строгий: одна операция `query` или `mutation`, корневые поля только
 * из перечня, без фрагментов. Подписки и всё, что разбор не понял, — отказ.
 */

type Token = { kind: 'name' | 'punct' | 'value'; text: string };

/** Шаг лексера: следующая позиция и лексема; `null` — текст вне грамматики. */
type Step = { next: number; token?: Token } | null;
/** Читатель одного вида лексем; `undefined` — вид не тот, пробует следующий. */
type Scanner = (source: string, at: number) => Step | undefined;

const PUNCT = new Set(['!', '$', '&', '(', ')', ':', '=', '@', '[', ']', '{', '|', '}']);

/** Позиция за последним символом подряд по образцу. */
function readWhile(source: string, at: number, pattern: RegExp): number {
  let i = at;
  while (i < source.length && pattern.test(source[i])) i += 1;
  return i;
}

/** Строка в кавычках: без перевода строки, экранирование `\\` пропускает символ. */
function readQuoted(source: string, at: number): Step {
  let i = at + 1;
  while (i < source.length && source[i] !== '"') {
    if (source[i] === '\n' || source[i] === '\r') return null;
    i += source[i] === '\\' ? 2 : 1;
  }
  return i < source.length ? { next: i + 1, token: { kind: 'value', text: '""' } } : null;
}

/** Блочная строка `"""…"""`. */
function readBlock(source: string, at: number): Step {
  const end = source.indexOf('"""', at + 3);
  return end < 0 ? null : { next: end + 3, token: { kind: 'value', text: '""' } };
}

const SCANNERS: Scanner[] = [
  (src, at) => (/[\s,\uFEFF]/.test(src[at]) ? { next: at + 1 } : undefined),
  (src, at) => (src[at] === '#' ? { next: readWhile(src, at, /[^\n\r]/) } : undefined),
  (src, at) => (src.startsWith('...', at) ? { next: at + 3, token: { kind: 'punct', text: '...' } } : undefined),
  (src, at) => (PUNCT.has(src[at]) ? { next: at + 1, token: { kind: 'punct', text: src[at] } } : undefined),
  (src, at) => {
    if (!/[A-Za-z_]/.test(src[at])) return undefined;
    const next = readWhile(src, at, /[A-Za-z0-9_]/);
    return { next, token: { kind: 'name', text: src.slice(at, next) } };
  },
  (src, at) => {
    if (!/[-0-9]/.test(src[at])) return undefined;
    const next = readWhile(src, at + 1, /[0-9.eE+-]/);
    return { next, token: { kind: 'value', text: src.slice(at, next) } };
  },
  (src, at) => (src.startsWith('"""', at) ? readBlock(src, at) : undefined),
  (src, at) => (src[at] === '"' ? readQuoted(src, at) : undefined),
];

/** Одна лексема с позиции; `null` — символ вне грамматики. */
function scanOne(source: string, at: number): Step {
  for (const scan of SCANNERS) {
    const step = scan(source, at);
    if (step !== undefined) return step;
  }
  return null;
}

/** Лексемы запроса GraphQL; `null` — запрос не по грамматике. */
function tokenize(source: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const step = scanOne(source, i);
    if (!step) return null;
    if (step.token) tokens.push(step.token);
    i = step.next;
  }
  return tokens;
}

/** Индекс за парной скобкой; `-1` — скобки не сбалансированы. */
function skipBalanced(tokens: Token[], start: number, open: string, close: string): number {
  let depth = 0;
  for (let i = start; i < tokens.length; i += 1) {
    if (tokens[i].kind !== 'punct') continue;
    if (tokens[i].text === open) depth += 1;
    else if (tokens[i].text === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** Скобки на позиции, если они есть; `-1` — скобки не сбалансированы. */
function skipOptional(tokens: Token[], at: number, open: string, close: string): number {
  return tokens[at]?.text === open ? skipBalanced(tokens, at, open, close) : at;
}

/** Директивы `@имя(…)` у поля или операции. */
function skipDirectives(tokens: Token[], start: number): number {
  let i = start;
  while (i >= 0 && tokens[i]?.text === '@' && tokens[i + 1]?.kind === 'name') {
    i = skipOptional(tokens, i + 2, '(', ')');
  }
  return i;
}

/**
 * Позиция `{` выборки операции: за словом `query`/`mutation`, именем,
 * переменными и директивами. `-1` — подписка либо операция вне грамматики.
 */
function operationStart(tokens: Token[]): number {
  if (tokens[0].kind !== 'name') return 0;
  if (tokens[0].text !== 'query' && tokens[0].text !== 'mutation') return -1;
  const afterName = tokens[1]?.kind === 'name' ? 2 : 1;
  const afterVars = skipOptional(tokens, afterName, '(', ')');
  return afterVars < 0 ? -1 : skipDirectives(tokens, afterVars);
}

/** Имя корневого поля с учётом псевдонима `alias: field`. */
function readFieldName(tokens: Token[], at: number): { field: string; next: number } | null {
  const first = tokens[at];
  if (first?.kind !== 'name') return null;
  if (tokens[at + 1]?.text !== ':') return { field: first.text, next: at + 1 };
  const real = tokens[at + 2];
  return real?.kind === 'name' ? { field: real.text, next: at + 3 } : null;
}

/**
 * Корневое поле: имя, аргументы, директивы и выборка. Фрагмент внутри
 * выборки разбор не проверяет — вид поля задаёт ядро.
 */
function readField(tokens: Token[], at: number): { field: string; next: number } | null {
  const name = readFieldName(tokens, at);
  if (!name) return null;
  let i = skipOptional(tokens, name.next, '(', ')');
  if (i >= 0) i = skipDirectives(tokens, i);
  if (i >= 0) i = skipOptional(tokens, i, '{', '}');
  return i < 0 ? null : { field: name.field, next: i };
}

/**
 * Корневые поля единственной операции запроса. `null` — подписка, несколько
 * операций, фрагмент или запрос вне грамматики.
 */
export function coreOperationFields(query: string): string[] | null {
  const tokens = tokenize(query);
  if (!tokens || tokens.length === 0) return null;
  const open = operationStart(tokens);
  if (open < 0 || tokens[open]?.text !== '{') return null;
  const end = skipBalanced(tokens, open, '{', '}');
  // После операции ничего: ни второй операции, ни определения фрагмента.
  if (end !== tokens.length) return null;
  const fields: string[] = [];
  for (let i = open + 1; i < end - 1; ) {
    const read = readField(tokens, i);
    if (!read) return null;
    fields.push(read.field);
    i = read.next;
  }
  return fields.length > 0 ? fields : null;
}

/** Запрос можно выполнить токеном пайщика: каждое корневое поле — из перечня пакета. */
export function isAllowedCoreRequest(query: string, allowed: readonly string[]): boolean {
  const fields = coreOperationFields(query);
  return fields !== null && fields.every((field) => field !== '__typename' && allowed.includes(field));
}
