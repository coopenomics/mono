import { t } from '~/i18n';
import { SignedDocumentRole } from '../enums/signed-document-role.enum';

/**
 * Превращает произвольную строку поиска в безопасный PostgreSQL `tsquery` для
 * конфигурации `russian` (и fallback `simple`):
 * - убирает знаки номера (`№`, `#`) и служебное слово «номер» непосредственно
 *   перед числом («протокол номер 18» / «№ 18» → «протокол:* & 18»);
 * - оставляет только буквы, цифры и точки внутри чисел/дат (`21.12.2026`, `100.00`) —
 *   операторы tsquery (`&`, `|`, `!`, `(`, `)`, `:`, `*`, `'`) не могут попасть в запрос;
 * - для коротких чисел (1–3 цифры, например номер протокола `18`) и дат/сумм с точкой
 *   ищет точное совпадение лексемы (чтобы `18` не находил `180` и `18.12.2026`);
 * - для слов, ФИО, хэшей и длинных номеров (4+ цифры) добавляет префикс `:*` для
 *   живого поиска по мере ввода.
 */
export function buildDocumentTsQuery(raw: string | undefined | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  // Заменяем `№`, `#`, русскую десятичную запятую (`100,00` → `100.00`) и
  // служебное слово «номер» в падежах, когда сразу за ним идёт число.
  const normalized = trimmed
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[№#]+/g, ' ')
    .replace(/(^|[^\p{L}\p{N}])номер(?:а|у|ом|е)?(?=\s+\d)/gu, '$1 ');

  const rawTokens = normalized.match(/[\p{L}\p{N}]+(?:\.[\p{N}]+)*/gu);
  if (!rawTokens || rawTokens.length === 0) return null;

  const seen = new Set<string>();
  const parts: string[] = [];

  for (const token of rawTokens) {
    if (seen.has(token)) continue;
    seen.add(token);

    // Короткий номер (1–3 цифры) или дата/сумма с точкой — точное совпадение токена.
    const isExactNumber = /^\d{1,3}$/.test(token) || token.includes('.');
    parts.push(isExactNumber ? token : `${token}:*`);
  }

  return parts.length > 0 ? parts.join(' & ') : null;
}

/**
 * Дополняет заголовок документа в результатах поиска номером протокола,
 * чтобы в выдаче было сразу видно «Протокол решения совета о расходах № 18»
 * и «Служебная записка-смета о расходах · Протокол № 18».
 */
export function formatSearchDocumentTitle(
  baseTitle: string,
  role: string,
  decisionId: number | null
): string {
  const title = baseTitle.trim();
  if (!decisionId || !Number.isFinite(decisionId) || decisionId <= 0) return title;

  const hasProtocolNum = new RegExp(`№\\s*${decisionId}(?!\\d)`).test(title);
  if (hasProtocolNum) return title;

  if (!title) return t('document.search.protocolOnly', { id: decisionId });
  if (role === SignedDocumentRole.Decision && /протокол/i.test(title)) {
    return `${title} № ${decisionId}`;
  }
  return t('document.search.titleWithProtocol', { title, id: decisionId });
}
