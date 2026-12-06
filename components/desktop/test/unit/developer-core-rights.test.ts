/**
 * Права ядра в заявке на модерацию: каталог ставит перечень прав из манифеста
 * версии в начало пояснения, стол делит пояснение на права и текст издателя.
 */
import { describe, expect, it } from 'vitest';
import { splitModerationBrief } from '../../extensions/developer/shared/lib/coreRights';
import { coreRightLines } from 'src/widgets/CatalogApp/lib/coreRights';

describe('права ядра в заявке на модерацию', () => {
  it('happy: перечень каталога разобран в порты и действия цепи, текст издателя отделён', () => {
    const out = splitModerationBrief(
      'Права ядра: порт accessToken, порт document, действие цепи eosio::refund. Первый выпуск приложения',
    );
    expect(out.rights).toEqual({
      ports: ['accessToken', 'document'],
      chainActions: ['eosio::refund'],
      expansion: false,
      notes: [],
      truncated: false,
    });
    expect(out.text).toBe('Первый выпуск приложения');
  });

  it('happy: обновление с новыми правами помечено расширением', () => {
    const out = splitModerationBrief('Обновление просит новые права ядра: порт chain. fix');
    expect(out.rights).toMatchObject({ ports: ['chain'], chainActions: [], expansion: true });
    expect(out.text).toBe('fix');
  });

  it('side: имя контракта с точкой не обрывает перечень', () => {
    const out = splitModerationBrief('Права ядра: действие цепи eosio.token::transfer, порт account.');
    expect(out.rights).toMatchObject({ chainActions: ['eosio.token::transfer'], ports: ['account'] });
    expect(out.text).toBe('');
  });

  it('side: замечание каталога вместо прав сохраняется замечанием', () => {
    const out = splitModerationBrief('Обновление просит новые права ядра: манифест версии не прочитан. текст');
    expect(out.rights).toMatchObject({ ports: [], chainActions: [], expansion: true, notes: ['манифест версии не прочитан'] });
  });

  it('break: пояснение без перечня каталога — прав нет, текст целиком принадлежит издателю', () => {
    expect(splitModerationBrief('Обычное пояснение без прав')).toEqual({ rights: null, text: 'Обычное пояснение без прав' });
    expect(splitModerationBrief('')).toEqual({ rights: null, text: '' });
    expect(splitModerationBrief(null)).toEqual({ rights: null, text: '' });
  });

  it('side: [apps.access.side.50] каталог обрезал перечень — целые пункты показаны, оборванный отброшен, перечень помечен неполным', () => {
    // Заявка «Стола заказов» 0.2.23 в боевом каталоге (05.12.2026): 2000 знаков, без точки в конце.
    const out = splitModerationBrief('Права ядра: порт accessToken, действие цепи branch::createaid, действие це');
    expect(out.rights).toEqual({
      ports: ['accessToken'],
      chainActions: ['branch::createaid'],
      expansion: false,
      notes: [],
      truncated: true,
    });
    expect(out.text).toBe('');
  });

  it('break: слова о правах в середине текста издателя перечнем не считаются', () => {
    const out = splitModerationBrief('Исправление. Права ядра: порт chain. остальное');
    expect(out.rights).toBeNull();
  });
});

describe('права ядра строками перечня (согласие председателя и модерация)', () => {
  it('happy: действия цепи — одна строка с общим текстом и перечнем действий (03.12.2026)', () => {
    const lines = coreRightLines(['document'], ['branch::createdec', 'branch::joindec', 'branch::exec']);
    expect(lines).toHaveLength(2);
    const actions = lines[1];
    expect(actions.codes).toEqual(['branch::createdec', 'branch::joindec', 'branch::exec']);
    expect(actions.title).toBe('Действия цепи');
    expect(actions.unknown).toBe(false);
    expect(lines[0]).toMatchObject({ code: 'document', codes: [], unknown: false });
  });

  it('side: без действий цепи строки действий нет', () => {
    expect(coreRightLines(['chain'], []).map((line) => line.key)).toEqual(['port:chain']);
  });

  it('happy: порты «Кооперативного участка» знакомы столу и названы словами (487-43)', () => {
    const lines = coreRightLines(['branchCard', 'powersOfAttorney'], []);
    expect(lines.every((line) => !line.unknown)).toBe(true);
    expect(lines.map((line) => line.title)).toEqual(['Карточки участков', 'Реестр доверенностей']);
  });

  it('side: снятый порт переноса данных (legacyData.trustee, задача 12) помечен незнакомым — у ядра его больше нет', () => {
    expect(coreRightLines(['legacyData.trustee'], [])[0]).toMatchObject({ title: 'legacyData.trustee', unknown: true });
  });

  it('break: порт вне перечня ядра помечен незнакомым', () => {
    expect(coreRightLines(['secretKeys'], [])[0]).toMatchObject({ title: 'secretKeys', unknown: true });
  });
});
