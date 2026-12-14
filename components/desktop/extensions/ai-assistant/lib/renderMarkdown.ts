/**
 * Лёгкий XSS-безопасный парсер GFM Markdown для ответов ИИ-помощника.
 * Сначала полностью экранирует HTML, затем преобразует блоки (таблицы, заголовки,
 * списки, цитаты, код, разделители) и инлайн-разметку в чистый HTML.
 */

const BLOCK_HEADING_RE = /^(#{1,4})\s+(.+)$/;
const BLOCK_UL_RE = /^[-*•]\s+/;
const BLOCK_OL_RE = /^\d+[.)]\s+/;
const BLOCK_HR_RE = /^(-{3,}|\*{3,}|_{3,})$/;
const INLINE_LINK_RE = /\[([^\]\[\n]+)\]\((https?:\/\/[^\s)"'<>`]+|\/(?![/\\])[^\s)"'<>`]*)\)/g;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let slotSeq = 0;

function formatEmphasis(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>');
}

function renderInline(escaped: string): string {
  const nonce = `${(++slotSeq).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  // Сначала защищаем инлайн-код, чтобы внутри него не срабатывали ссылки, * и _
  const codeSlots: string[] = [];
  let out = escaped.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code>${code}</code>`);
    return `@@SLOT${nonce}C${idx}@@`;
  });

  // Безопасные ссылки (только http/https и относительные пути без // и /\) выносим в слоты до **/__/~~
  const linkSlots: string[] = [];
  out = out.replace(INLINE_LINK_RE, (_m, label: string, url: string) => {
    const idx = linkSlots.length;
    linkSlots.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${formatEmphasis(label)}</a>`);
    return `@@SLOT${nonce}L${idx}@@`;
  });

  out = formatEmphasis(out);

  const linkRe = new RegExp(`@@SLOT${nonce}L(\\d+)@@`, 'g');
  const codeRe = new RegExp(`@@SLOT${nonce}C(\\d+)@@`, 'g');
  out = out.replace(linkRe, (_m, idx: string) => linkSlots[Number(idx)] ?? '');
  out = out.replace(codeRe, (_m, idx: string) => codeSlots[Number(idx)] ?? '');
  return out;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function isTableStart(lines: string[], idx: number): boolean {
  return idx + 1 < lines.length && lines[idx].trim().includes('|') && isTableSeparator(lines[idx + 1]);
}

function isSingleLineBlockStart(trimmed: string): boolean {
  return (
    !trimmed ||
    trimmed.startsWith('```') ||
    trimmed.startsWith('>') ||
    BLOCK_HEADING_RE.test(trimmed) ||
    BLOCK_UL_RE.test(trimmed) ||
    BLOCK_OL_RE.test(trimmed) ||
    BLOCK_HR_RE.test(trimmed)
  );
}

interface ParsedBlock {
  chunk: string | null;
  nextIndex: number;
}

function parseCodeBlock(lines: string[], startIndex: number): ParsedBlock {
  const codeLines: string[] = [];
  let i = startIndex + 1;
  while (i < lines.length && !lines[i].trim().startsWith('```')) {
    codeLines.push(lines[i]);
    i += 1;
  }
  if (i < lines.length) i += 1;
  return {
    chunk: `<pre class="ai-md-pre"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`,
    nextIndex: i,
  };
}

function resolveAlignment(sep: string): string {
  if (sep.startsWith(':') && sep.endsWith(':')) return 'center';
  if (sep.endsWith(':')) return 'right';
  return 'left';
}

function renderTableRowCells(row: string[], colCount: number, alignments: string[], tag: 'th' | 'td'): string {
  const cells: string[] = [];
  for (let idx = 0; idx < colCount; idx += 1) {
    const align = alignments[idx] ?? 'left';
    const content = renderInline(escapeHtml(row[idx] ?? ''));
    cells.push(`<${tag} style="text-align:${align}">${content}</${tag}>`);
  }
  return cells.join('');
}

function parseTableBlock(lines: string[], startIndex: number): ParsedBlock {
  const headers = splitTableRow(lines[startIndex]);
  const alignments = splitTableRow(lines[startIndex + 1]).map(resolveAlignment);
  let i = startIndex + 2;
  const bodyRows: string[][] = [];
  while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
    bodyRows.push(splitTableRow(lines[i]));
    i += 1;
  }
  const thead = renderTableRowCells(headers, headers.length, alignments, 'th');
  const tbody = bodyRows
    .map((row) => `<tr>${renderTableRowCells(row, headers.length, alignments, 'td')}</tr>`)
    .join('');
  return {
    chunk: `<div class="ai-md-table-wrap"><table class="ai-md-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`,
    nextIndex: i,
  };
}

function parseQuoteBlock(lines: string[], startIndex: number): ParsedBlock {
  const quoteLines: string[] = [];
  let i = startIndex;
  while (i < lines.length && lines[i].trim().startsWith('>')) {
    quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
    i += 1;
  }
  return {
    chunk: `<blockquote class="ai-md-quote">${quoteLines.map((q) => renderInline(escapeHtml(q))).join('<br>')}</blockquote>`,
    nextIndex: i,
  };
}

function parseListBlock(lines: string[], startIndex: number, ordered: boolean): ParsedBlock {
  const markerRe = ordered ? BLOCK_OL_RE : BLOCK_UL_RE;
  const items: string[] = [];
  let i = startIndex;
  while (i < lines.length && markerRe.test(lines[i].trim())) {
    items.push(`<li>${renderInline(escapeHtml(lines[i].trim().replace(markerRe, '')))}</li>`);
    i += 1;
  }
  const tag = ordered ? 'ol' : 'ul';
  const cls = ordered ? 'ai-md-list ai-md-list--ol' : 'ai-md-list';
  return { chunk: `<${tag} class="${cls}">${items.join('')}</${tag}>`, nextIndex: i };
}

function parseParagraphBlock(lines: string[], startIndex: number): ParsedBlock {
  const paraLines: string[] = [];
  let i = startIndex;
  while (i < lines.length) {
    const cur = lines[i].trim();
    if (isSingleLineBlockStart(cur) || isTableStart(lines, i)) break;
    paraLines.push(renderInline(escapeHtml(lines[i])));
    i += 1;
  }
  return { chunk: `<p class="ai-md-p">${paraLines.join('<br>')}</p>`, nextIndex: i };
}

function parseNextBlock(lines: string[], i: number): ParsedBlock {
  const trimmed = lines[i].trim();
  if (!trimmed) return { chunk: null, nextIndex: i + 1 };
  if (trimmed.startsWith('```')) return parseCodeBlock(lines, i);
  if (BLOCK_HR_RE.test(trimmed)) return { chunk: '<hr class="ai-md-hr">', nextIndex: i + 1 };

  const headingMatch = BLOCK_HEADING_RE.exec(trimmed);
  if (headingMatch) {
    const level = headingMatch[1].length;
    return {
      chunk: `<h${level + 2} class="ai-md-h ai-md-h--${level}">${renderInline(escapeHtml(headingMatch[2]))}</h${level + 2}>`,
      nextIndex: i + 1,
    };
  }
  if (isTableStart(lines, i)) return parseTableBlock(lines, i);
  if (trimmed.startsWith('>')) return parseQuoteBlock(lines, i);
  if (BLOCK_UL_RE.test(trimmed)) return parseListBlock(lines, i, false);
  if (BLOCK_OL_RE.test(trimmed)) return parseListBlock(lines, i, true);
  return parseParagraphBlock(lines, i);
}

export function renderMarkdown(raw: string): string {
  if (!raw) return '';
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const { chunk, nextIndex } = parseNextBlock(lines, i);
    if (chunk) html.push(chunk);
    i = nextIndex;
  }
  return html.join('');
}
