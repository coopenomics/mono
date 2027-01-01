/**
 * Стили документа — только для этого документа, в отдельном CSS-слое `@layer doc-template`.
 *
 * Шаблон приносит свой `<style>` с правилами вида `.digital-document p { … }`
 * или просто `h1 { … }`. Без изоляции такой тег действует на всю страницу,
 * а правила с `!important` и жёсткими кеглями/цветами спорят с темой кабинета.
 *
 * 1. Каждое правило получает префикс контейнера документа (`[data-doc-scope]`),
 *    поэтому стиль не выходит за пределы своего документа.
 * 2. Внутренние `!important` внутри `<style>` снимаются, и блок оборачивается в
 *    `@layer doc-template { … }`. По каскаду CSS это даёт строго предсказуемый
 *    порядок без войны `!important`:
 *      - `@layer doc-template` — раскладка и кастомные классы шаблона;
 *      - неслойный канон `.doc-canon` — шрифт, шкала заголовков, цвета темы и таблицы;
 *      - инлайн-атрибуты `style="…"` на тегах — выравнивание шапок и `margin: 0`.
 */
export function scopeDocumentStyles(html: string, scope: string): string {
  if (!html || !html.includes('<style')) return html;
  const prefix = `[data-doc-scope="${scope}"]`;
  return html.replace(
    /(<style[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_, open: string, css: string, close: string) => {
      const cleaned = stripImportant(css);
      const scoped = scopeCss(cleaned, prefix);
      return `${open}@layer doc-template{${scoped}}${close}`;
    },
  );
}

/** Снять `!important` из правил `<style>` шаблона, чтобы слой не перебивал канон. */
function stripImportant(css: string): string {
  return css.replace(/\s*!important\b/gi, '');
}

/** Переписать правила CSS с префиксом области. */
export function scopeCss(css: string, prefix: string): string {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let out = '';
  let i = 0;
  while (i < source.length) {
    const open = source.indexOf('{', i);
    if (open === -1) {
      out += source.slice(i);
      break;
    }
    const head = source.slice(i, open);
    const close = matchingBrace(source, open);
    const body = source.slice(open + 1, close);
    const selector = head.trim();
    if (/^@(media|supports|container|layer)\b/i.test(selector)) {
      out += `${head}{${scopeCss(body, prefix)}}`;
    } else if (selector.startsWith('@')) {
      out += `${head}{${body}}`;
    } else {
      out += `${scopeSelectorList(selector, prefix)}{${body}}`;
    }
    i = close + 1;
  }
  return out;
}

function matchingBrace(source: string, open: number): number {
  let depth = 0;
  for (let j = open; j < source.length; j++) {
    if (source[j] === '{') depth++;
    else if (source[j] === '}') {
      depth--;
      if (depth === 0) return j;
    }
  }
  return source.length - 1;
}

/** Список селекторов через запятую; запятые внутри `:is(…)`/`:not(…)` не делят. */
function scopeSelectorList(list: string, prefix: string): string {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let j = 0; j < list.length; j++) {
    const ch = list[j];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(list.slice(start, j));
      start = j + 1;
    }
  }
  parts.push(list.slice(start));
  return parts.map((part) => scopeSelector(part.trim(), prefix)).join(', ');
}

// Корень документа (`html`, `body`, `:root`) — это сам контейнер документа.
function scopeSelector(selector: string, prefix: string): string {
  if (!selector) return selector;
  const root = selector.match(/^(html|body|:root)\b\s*/i);
  if (root) {
    const rest = selector.slice(root[0].length);
    return rest ? `${prefix} ${rest}` : prefix;
  }
  return `${prefix} ${selector}`;
}
