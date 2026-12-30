export interface MentionSegment {
  type: 'text' | 'mention';
  value: string;
  username?: string;
  displayName?: string;
}

export interface MentionMember {
  username: string;
  display_name: string;
}

const MENTION_TOKEN_REGEX = /(^|[\s(«"'[.,;:!?])(@([a-z1-5.]{1,13}))\b/g;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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
 * Подставляет выбранное `@ФИО ` (или метку) вместо текущего фрагмента ввода после `@`.
 */
export function insertMentionAtQuery(
  text: string,
  active: ActiveMentionQuery,
  label: string,
): { text: string; cursorPosition: number } {
  const before = text.slice(0, active.startIndex);
  const after = text.slice(active.endIndex);
  const inserted = `@${label} `;
  const nextText = `${before}${inserted}${after}`;
  return {
    text: nextText,
    cursorPosition: before.length + inserted.length,
  };
}

/**
 * Переводит человекочитаемые `@ФИО` из редактора в канонические `@username`
 * перед отправкой сообщения на сервер.
 */
export function encodeDisplayMentionsToUsernames(
  text: string,
  members: readonly MentionMember[],
  preferredByDisplayName?: ReadonlyMap<string, string>,
): string {
  if (!text || members.length === 0) return text;

  const usernameByKey = new Map<string, string>();
  const uniqueNames: string[] = [];

  for (const member of members) {
    const cleanName = member.display_name.trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    if (!usernameByKey.has(key)) {
      usernameByKey.set(key, preferredByDisplayName?.get(key) ?? member.username);
      uniqueNames.push(cleanName);
    }
  }

  if (uniqueNames.length === 0) return text;

  // Сначала проверяем более длинные ФИО, чтобы короткое имя не перекрыло полное.
  const sortedNames = [...uniqueNames].sort((a, b) => b.length - a.length);
  const pattern = sortedNames.map(escapeRegExp).join('|');
  // i18n-ignore: класс символов кириллицы в регулярном выражении поиска @ФИО
  const regex = new RegExp(`(^|[\\s(«"'[.,;:!?])@(${pattern})(?=$|[^a-zA-Zа-яА-ЯёЁ0-9_])`, 'gi');

  return text.replace(regex, (full, prefix: string, matchedName: string) => {
    const username = usernameByKey.get(matchedName.toLowerCase());
    if (!username) return full;
    return `${prefix}@${username}`;
  });
}

/**
 * Переводит сохранённые на сервере `@username` обратно в человекочитаемые `@ФИО`
 * при открытии сообщения на редактирование.
 */
export function decodeUsernamesToDisplayMentions(
  body: string,
  memberNamesByUsername: ReadonlyMap<string, string>,
): string {
  if (!body || memberNamesByUsername.size === 0) return body;

  return parseMentionSegments(body, memberNamesByUsername)
    .map((segment) => (segment.type === 'mention' && segment.displayName ? `@${segment.displayName}` : segment.value))
    .join('');
}
