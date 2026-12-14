/**
 * Лёгкий XSS-безопасный парсер GFM Markdown для ответов ИИ-помощника.
 * Сначала полностью экранирует HTML, затем преобразует блоки (таблицы, заголовки,
 * списки, цитаты, код, разделители) и инлайн-разметку в чистый HTML.
 */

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

  // Безопасные ссылки (только http/https и относительные пути без //) выносим в слоты до **/__/~~
  const linkSlots: string[] = [];
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)"'<>]+|\/(?!\/)[^\s)"'<>]*)\)/g,
    (_m, label: string, url: string) => {
      const idx = linkSlots.length;
      linkSlots.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${formatEmphasis(label)}</a>`);
      return `@@SLOT${nonce}L${idx}@@`;
    }
  );

  // Жирный, курсив и зачёркивание
  out = formatEmphasis(out);

  // Возвращаем ссылки и инлайн-код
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

export function renderMarkdown(raw: string): string {
  if (!raw) return '';
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Пустая строка
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Блок кода ```
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      html.push(`<pre class="ai-md-pre"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Горизонтальный разделитель
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push('<hr class="ai-md-hr">');
      i += 1;
      continue;
    }

    // Заголовки # .. ####
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      html.push(`<h${level + 2} class="ai-md-h ai-md-h--${level}">${renderInline(escapeHtml(headingMatch[2]))}</h${level + 2}>`);
      i += 1;
      continue;
    }

    // GFM-таблица (строка заголовков + строка разделителей |---|---|)
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const alignments = splitTableRow(lines[i + 1]).map((sep) => {
        if (sep.startsWith(':') && sep.endsWith(':')) return 'center';
        if (sep.endsWith(':')) return 'right';
        return 'left';
      });
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        bodyRows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const thead = headers
        .map((cell, idx) => `<th style="text-align:${alignments[idx] ?? 'left'}">${renderInline(escapeHtml(cell))}</th>`)
        .join('');
      const tbody = bodyRows
        .map(
          (row) =>
            `<tr>${headers
              .map(
                (_h, idx) =>
                  `<td style="text-align:${alignments[idx] ?? 'left'}">${renderInline(escapeHtml(row[idx] ?? ''))}</td>`
              )
              .join('')}</tr>`
        )
        .join('');
      html.push(
        `<div class="ai-md-table-wrap"><table class="ai-md-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`
      );
      continue;
    }

    // Цитата >
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      html.push(
        `<blockquote class="ai-md-quote">${quoteLines.map((q) => renderInline(escapeHtml(q))).join('<br>')}</blockquote>`
      );
      continue;
    }

    // Маркированный список
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(escapeHtml(lines[i].trim().replace(/^[-*•]\s+/, '')))}</li>`);
        i += 1;
      }
      html.push(`<ul class="ai-md-list">${items.join('')}</ul>`);
      continue;
    }

    // Нумерованный список
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(escapeHtml(lines[i].trim().replace(/^\d+[.)]\s+/, '')))}</li>`);
        i += 1;
      }
      html.push(`<ol class="ai-md-list ai-md-list--ol">${items.join('')}</ol>`);
      continue;
    }

    // Обычный абзац (до пустой строки или начала другого блока)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        cur.startsWith('```') ||
        cur.startsWith('>') ||
        /^(#{1,4})\s+/.test(cur) ||
        /^[-*•]\s+/.test(cur) ||
        /^\d+[.)]\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(renderInline(escapeHtml(lines[i])));
      i += 1;
    }
    html.push(`<p class="ai-md-p">${paraLines.join('<br>')}</p>`);
  }

  return html.join('');
}
