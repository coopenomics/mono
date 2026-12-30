export interface MentionSegment {
  type: 'text' | 'mention';
  value: string;
  username?: string;
  displayName?: string;
}

const MENTION_TOKEN_REGEX = /(^|[\s(«"'[.,;:!?])(@([a-z1-5.]{1,13}))\b/g;

/**
 * Разбивает текст сообщения на безопасные сегменты (обычный текст и упоминания
 * членов совета) для рендеринга без `v-html`.
 */
export function parseMentionSegments(
  body: string,
  memberNamesByUsername: ReadonlyMap<string, string>,
): MentionSegment[] {
  if (!body) return [];

  const segments: MentionSegment[] = [];
  let lastIndex = 0;
  MENTION_TOKEN_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = MENTION_TOKEN_REGEX.exec(body)) !== null) {
    const prefix = match[1] ?? '';
    const fullToken = match[2] ?? '';
    const username = (match[3] ?? '').toLowerCase();
    const tokenStart = match.index + prefix.length;

    const displayName = memberNamesByUsername.get(username);
    if (!displayName) continue;

    if (tokenStart > lastIndex) {
      segments.push({ type: 'text', value: body.slice(lastIndex, tokenStart) });
    }
    segments.push({
      type: 'mention',
      value: fullToken,
      username,
      displayName,
    });
    lastIndex = tokenStart + fullToken.length;
  }

  if (lastIndex < body.length) {
    segments.push({ type: 'text', value: body.slice(lastIndex) });
  }

  return segments;
}

export interface ActiveMentionQuery {
  /** Позиция символа `@` в строке ввода. */
  startIndex: number;
  /** Позиция курсора, до которой идёт замена. */
  endIndex: number;
  /** Текст после `@` для фильтрации списка членов совета. */
  query: string;
}

/**
 * Определяет, находится ли курсор внутри активного `@упоминания` в поле ввода.
 */
export function findActiveMentionQuery(text: string, cursorPosition: number): ActiveMentionQuery | null {
  const beforeCursor = text.slice(0, Math.max(0, cursorPosition));
  const match = /(^|[\s(«"'[.,;:!?])@([a-zA-Zа-яА-ЯёЁ0-9._-]{0,30})$/.exec(beforeCursor);
  if (!match) return null;

  const prefix = match[1] ?? '';
  const query = match[2] ?? '';
  const startIndex = beforeCursor.length - query.length - 1;
  if (startIndex < 0 || beforeCursor[startIndex] !== '@') return null;
  if (prefix && startIndex - prefix.length < 0) return null;

  return {
    startIndex,
    endIndex: cursorPosition,
    query,
  };
}

/**
 * Подставляет выбранное `@username ` вместо текущего фрагмента ввода после `@`.
 */
export function insertMentionAtQuery(
  text: string,
  active: ActiveMentionQuery,
  username: string,
): { text: string; cursorPosition: number } {
  const before = text.slice(0, active.startIndex);
  const after = text.slice(active.endIndex);
  const inserted = `@${username} `;
  const nextText = `${before}${inserted}${after}`;
  return {
    text: nextText,
    cursorPosition: before.length + inserted.length,
  };
}
