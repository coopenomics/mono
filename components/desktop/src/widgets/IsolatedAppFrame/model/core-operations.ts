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

const PUNCT = new Set(['!', '$', '&', '(', ')', ':', '=', '@', '[', ']', '{', '|', '}']);

/** Лексемы запроса GraphQL; `null` — запрос не по грамматике. */
function tokenize(source: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/[\s,﻿]/.test(ch)) {
      i += 1;
    } else if (ch === '#') {
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') i += 1;
    } else if (source.startsWith('...', i)) {
      tokens.push({ kind: 'punct', text: '...' });
      i += 3;
    } else if (PUNCT.has(ch)) {
      tokens.push({ kind: 'punct', text: ch });
      i += 1;
    } else if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) i += 1;
      tokens.push({ kind: 'name', text: source.slice(start, i) });
    } else if (/[-0-9]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < source.length && /[0-9.eE+-]/.test(source[i])) i += 1;
      tokens.push({ kind: 'value', text: source.slice(start, i) });
    } else if (source.startsWith('"""', i)) {
      const end = source.indexOf('"""', i + 3);
      if (end < 0) return null;
      tokens.push({ kind: 'value', text: '""' });
      i = end + 3;
    } else if (ch === '"') {
      i += 1;
      while (i < source.length && source[i] !== '"') {
        if (source[i] === '\n' || source[i] === '\r') return null;
        i += source[i] === '\\' ? 2 : 1;
      }
      if (i >= source.length) return null;
      tokens.push({ kind: 'value', text: '""' });
      i += 1;
    } else {
      return null;
    }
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

/** Директивы `@имя(…)` у поля или операции. */
function skipDirectives(tokens: Token[], start: number): number {
  let i = start;
  while (tokens[i]?.text === '@' && tokens[i + 1]?.kind === 'name') {
    i += 2;
    if (tokens[i]?.text === '(') {
      i = skipBalanced(tokens, i, '(', ')');
      if (i < 0) return -1;
    }
  }
  return i;
}

/**
 * Корневые поля единственной операции запроса. `null` — подписка, несколько
 * операций, фрагмент или запрос вне грамматики.
 */
export function coreOperationFields(query: string): string[] | null {
  const tokens = tokenize(query);
  if (!tokens || tokens.length === 0) return null;
  let i = 0;
  if (tokens[0].kind === 'name') {
    if (tokens[0].text !== 'query' && tokens[0].text !== 'mutation') return null;
    i = 1;
    if (tokens[i]?.kind === 'name') i += 1;
    if (tokens[i]?.text === '(') {
      i = skipBalanced(tokens, i, '(', ')');
      if (i < 0) return null;
    }
    i = skipDirectives(tokens, i);
    if (i < 0) return null;
  }
  if (tokens[i]?.text !== '{') return null;
  const end = skipBalanced(tokens, i, '{', '}');
  // После операции ничего: ни второй операции, ни определения фрагмента.
  if (end !== tokens.length) return null;
  const fields: string[] = [];
  i += 1;
  while (i < end - 1) {
    if (tokens[i].kind !== 'name') return null;
    let field = tokens[i].text;
    i += 1;
    if (tokens[i]?.text === ':') {
      if (tokens[i + 1]?.kind !== 'name') return null;
      field = tokens[i + 1].text;
      i += 2;
    }
    if (tokens[i]?.text === '(') {
      i = skipBalanced(tokens, i, '(', ')');
      if (i < 0) return null;
    }
    i = skipDirectives(tokens, i);
    if (i < 0) return null;
    if (tokens[i]?.text === '{') {
      const close = skipBalanced(tokens, i, '{', '}');
      if (close < 0) return null;
      // Фрагмент внутри выборки разбор не проверяет — вид поля задаёт ядро.
      i = close;
    }
    fields.push(field);
  }
  return fields.length > 0 ? fields : null;
}

/** Запрос можно выполнить токеном пайщика: каждое корневое поле — из перечня пакета. */
export function isAllowedCoreRequest(query: string, allowed: readonly string[]): boolean {
  const fields = coreOperationFields(query);
  return fields !== null && fields.every((field) => field !== '__typename' && allowed.includes(field));
}
