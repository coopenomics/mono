import {
  extractMentionsFromBody,
  replaceMentionUsernamesWithDisplayNames,
} from '~/domain/agenda/utils/extract-mentions.util';

describe('extractMentionsFromBody', () => {
  const council = new Set(['chairman1', 'member1', 'member.two']);

  it('извлекает упоминания действующих членов совета из текста и явного списка', () => {
    const result = extractMentionsFromBody(
      'Коллеги, @member1 и @member.two, посмотрите пожалуйста документы.',
      ['chairman1'],
      council,
      'other'
    );
    expect(result).toEqual(['chairman1', 'member1', 'member.two']);
  });

  it('исключает самого автора, дубликаты и аккаунты вне совета', () => {
    const result = extractMentionsFromBody(
      '@chairman1 @member1 @member1 @stranger @unknown.acc',
      ['chairman1', 'stranger', 'member1'],
      council,
      'chairman1'
    );
    expect(result).toEqual(['member1']);
  });

  it('не путает email-адрес с упоминанием', () => {
    const result = extractMentionsFromBody('Напишите на test@member1.ru', undefined, council, 'chairman1');
    expect(result).toEqual([]);
  });

  it('заменяет @username на @ФИО в выдержке текста, не трогая email и неизвестные аккаунты', () => {
    const names = new Map<string, string>([
      ['member1', 'Петров П. П.'],
      ['chairman1', 'Иванов И. И.'],
    ]);
    const formatted = replaceMentionUsernamesWithDisplayNames(
      '@member1 и @chairman1, почта test@member1.ru и @unknown',
      names
    );
    expect(formatted).toBe('@Петров П. П. и @Иванов И. И., почта test@member1.ru и @unknown');
  });
});
