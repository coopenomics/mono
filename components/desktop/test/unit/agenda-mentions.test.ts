import { describe, expect, it } from 'vitest';
import {
  decodeUsernamesToDisplayMentions,
  encodeDisplayMentionsToUsernames,
  findActiveMentionQuery,
  insertMentionAtQuery,
  parseMentionSegments,
} from 'src/entities/Agenda/lib/mentions';

describe('agenda discussion mentions helper', () => {
  const members = new Map<string, string>([
    ['chair1', 'Иванов Иван Иванович'],
    ['member.two', 'Петров Пётр Петрович'],
  ]);

  const memberList = [
    { username: 'chair1', display_name: 'Иванов Иван Иванович' },
    { username: 'member.two', display_name: 'Петров Пётр Петрович' },
  ];

  it('разбивает текст на обычные фрагменты и упоминания известных членов совета', () => {
    const segments = parseMentionSegments('Коллеги @chair1 и @member.two, проверьте @unknown', members);
    expect(segments).toEqual([
      { type: 'text', value: 'Коллеги ' },
      { type: 'mention', value: '@chair1', username: 'chair1', displayName: 'Иванов Иван Иванович' },
      { type: 'text', value: ' и ' },
      { type: 'mention', value: '@member.two', username: 'member.two', displayName: 'Петров Пётр Петрович' },
      { type: 'text', value: ', проверьте @unknown' },
    ]);
  });

  it('не считает email-адрес упоминанием', () => {
    const segments = parseMentionSegments('Почта: user@chair1.ru', members);
    expect(segments).toEqual([{ type: 'text', value: 'Почта: user@chair1.ru' }]);
  });

  it('находит активный запрос @упоминания и подставляет ФИО в редактор', () => {
    const text = 'Привет, @ива';
    const active = findActiveMentionQuery(text, text.length);
    expect(active).toEqual({ startIndex: 8, endIndex: 12, query: 'ива' });

    const inserted = insertMentionAtQuery(text, active!, 'Иванов Иван Иванович');
    expect(inserted).toEqual({ text: 'Привет, @Иванов Иван Иванович ', cursorPosition: 30 });
  });

  it('кодирует @ФИО из редактора в @username при отправке и декодирует обратно при редактировании', () => {
    const editorText = '@Иванов Иван Иванович, прошу согласовать с @Петров Пётр Петрович.';
    const encoded = encodeDisplayMentionsToUsernames(editorText, memberList);
    expect(encoded).toBe('@chair1, прошу согласовать с @member.two.');

    const decoded = decodeUsernamesToDisplayMentions(encoded, members);
    expect(decoded).toBe(editorText);
  });

  it('учитывает выбранного члена совета при совпадении ФИО', () => {
    const duplicateMembers = [
      { username: 'ivanov1', display_name: 'Иванов Иван Иванович' },
      { username: 'ivanov2', display_name: 'Иванов Иван Иванович' },
    ];
    const preferred = new Map<string, string>([['иванов иван иванович', 'ivanov2']]);

    expect(encodeDisplayMentionsToUsernames('@Иванов Иван Иванович привет', duplicateMembers, preferred)).toBe(
      '@ivanov2 привет',
    );
  });
});
