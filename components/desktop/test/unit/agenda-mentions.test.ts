import { describe, expect, it } from 'vitest';
import {
  findActiveMentionQuery,
  insertMentionAtQuery,
  parseMentionSegments,
} from 'src/entities/Agenda/lib/mentions';

describe('agenda discussion mentions helper', () => {
  const members = new Map<string, string>([
    ['chair1', 'Иванов Иван Иванович'],
    ['member.two', 'Петров Пётр Петрович'],
  ]);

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

  it('находит активный запрос @упоминания и корректно подставляет username', () => {
    const text = 'Привет, @ива';
    const active = findActiveMentionQuery(text, text.length);
    expect(active).toEqual({ startIndex: 8, endIndex: 12, query: 'ива' });

    const inserted = insertMentionAtQuery(text, active!, 'chair1');
    expect(inserted).toEqual({ text: 'Привет, @chair1 ', cursorPosition: 16 });
  });
});
