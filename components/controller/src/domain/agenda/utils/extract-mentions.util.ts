/**
 * Извлекает уникальные имена действующих членов совета, упомянутые в тексте
 * сообщения (`@username`) или переданные явно.
 *
 * Имена аккаунтов Antelope/EOSIO состоят из строчных латинских букв, цифр 1-5 и точек (до 13 символов).
 * Автор сообщения и аккаунты вне состава совета исключаются.
 */
const MENTION_REGEX = /(^|[\s(«"'[.,;:!?])@([a-z1-5.]{1,13})\b/g;

export function extractMentionsFromBody(
  body: string,
  explicitMentions: readonly string[] | undefined,
  councilUsernames: ReadonlySet<string>,
  authorUsername: string
): string[] {
  const result = new Set<string>();
  const normalizedAuthor = authorUsername.trim().toLowerCase();

  const tryAdd = (raw: string): void => {
    const candidate = raw.trim().toLowerCase();
    if (!candidate || candidate === normalizedAuthor) return;
    if (councilUsernames.has(candidate)) {
      result.add(candidate);
    }
  };

  if (explicitMentions) {
    for (const username of explicitMentions) {
      if (typeof username === 'string') tryAdd(username);
    }
  }

  let match: RegExpExecArray | null;
  MENTION_REGEX.lastIndex = 0;
  while ((match = MENTION_REGEX.exec(body)) !== null) {
    if (match[2]) tryAdd(match[2]);
  }

  return [...result];
}

/**
 * Заменяет канонические токены `@username` в тексте сообщения на человекочитаемые
 * `@ФИО` по словарю имён (для выдержек в письмах, push и in-app уведомлениях).
 */
export function replaceMentionUsernamesWithDisplayNames(
  body: string,
  namesByUsername: ReadonlyMap<string, string>
): string {
  if (!body || namesByUsername.size === 0) return body;

  MENTION_REGEX.lastIndex = 0;
  return body.replace(MENTION_REGEX, (full, prefix: string, rawUsername: string) => {
    const displayName = namesByUsername.get(rawUsername.toLowerCase());
    if (!displayName) return full;
    return `${prefix}@${displayName}`;
  });
}
