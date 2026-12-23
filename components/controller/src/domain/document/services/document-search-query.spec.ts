import { SignedDocumentRole } from '../enums/signed-document-role.enum';
import { buildDocumentTsQuery, formatSearchDocumentTitle } from './document-search-query';

describe('buildDocumentTsQuery', () => {
  it('превращает «протокол 18», «протокол № 18» и «протокол номер 18» в один запрос', () => {
    expect(buildDocumentTsQuery('протокол 18')).toBe('протокол:* & 18');
    expect(buildDocumentTsQuery('протокол № 18')).toBe('протокол:* & 18');
    expect(buildDocumentTsQuery('протокол №18')).toBe('протокол:* & 18');
    expect(buildDocumentTsQuery('протокол номер 18')).toBe('протокол:* & 18');
    expect(buildDocumentTsQuery('протокола номера 18')).toBe('протокола:* & 18');
  });

  it('сохраняет слово «номер», если после него нет числа', () => {
    expect(buildDocumentTsQuery('номер телефона')).toBe('номер:* & телефона:*');
  });

  it('разбирает «№ 18» и «номер 18» как точное число без префикса', () => {
    expect(buildDocumentTsQuery('№ 18')).toBe('18');
    expect(buildDocumentTsQuery('номер 18')).toBe('18');
    expect(buildDocumentTsQuery('#7')).toBe('7');
  });

  it('сохраняет даты и суммы с точкой или запятой как точные токены и хэши с префиксом', () => {
    expect(buildDocumentTsQuery('21.12.2026')).toBe('21.12.2026');
    expect(buildDocumentTsQuery('100.00 чай')).toBe('100.00 & чай:*');
    expect(buildDocumentTsQuery('100,00 чай')).toBe('100.00 & чай:*');
    expect(buildDocumentTsQuery('1AE84514')).toBe('1ae84514:*');
    expect(buildDocumentTsQuery('2026')).toBe('2026:*');
  });

  it('отбрасывает спецсимволы tsquery и возвращает null для пустых строк', () => {
    expect(buildDocumentTsQuery("Иванов & (Петров)!:'*")).toBe('иванов:* & петров:*');
    expect(buildDocumentTsQuery('')).toBeNull();
    expect(buildDocumentTsQuery('   №№  ')).toBeNull();
  });
});

describe('formatSearchDocumentTitle', () => {
  it('добавляет «№ N» к заголовку протокола решения совета', () => {
    expect(formatSearchDocumentTitle('Протокол решения совета о расходах', SignedDocumentRole.Decision, 18)).toBe(
      'Протокол решения совета о расходах № 18'
    );
  });

  it('добавляет «· Протокол № N» к решению без слова «протокол» и к заявлению', () => {
    expect(
      formatSearchDocumentTitle('Решение совета о приёме пайщика в кооператив', SignedDocumentRole.Decision, 17)
    ).toBe('Решение совета о приёме пайщика в кооператив · Протокол № 17');
    expect(formatSearchDocumentTitle('Служебная записка-смета о расходах', SignedDocumentRole.Statement, 18)).toBe(
      'Служебная записка-смета о расходах · Протокол № 18'
    );
  });

  it('не дублирует номер, если он уже есть в заголовке', () => {
    expect(formatSearchDocumentTitle('Протокол № 18', SignedDocumentRole.Decision, 18)).toBe('Протокол № 18');
    expect(formatSearchDocumentTitle('Заявление на вступление', SignedDocumentRole.Statement, null)).toBe(
      'Заявление на вступление'
    );
  });
});
