/**
 * Содержание процесса на столе бухгалтера (слово владельца 17.11.2026): по
 * процессу видно имущество, стороны, суммы и состояние, а не только учёт.
 * Каждое приложение описывает свои процессы в реестре processContent; процесс
 * без описания либо со стёртой записью получает общее содержание из сводки.
 *
 * Содержание поставки «Стола заказов» проверяет тест
 * marketplace-process-content.test.ts репозитория C9S/app-marketplace (487-46).
 */
import {
  contentAsset,
  contentDay,
  contentFact,
  contentMoney,
  processContentRegistry,
  type ProcessContentDTO,
} from '@coopenomics/extension-kit';

const HASH = 'ab'.repeat(32);

function card(title: string): ProcessContentDTO {
  return { title, subtitle: null, image_url: null, amount: null, amount_label: null, status: null, facts: [], links: [] };
}

describe('реестр содержания процесса', () => {
  it('отдаёт описание приложения процесса', async () => {
    processContentRegistry.register('p.test.own', { content: async () => card('Описание приложения') });
    processContentRegistry.registerFallback({ content: async () => card('Общее') });
    expect((await processContentRegistry.describe(HASH, 'voskhod', 'p.test.own'))?.title).toBe('Описание приложения');
  });

  it('без описания приложения отдаёт общее содержание из сводки', async () => {
    processContentRegistry.registerFallback({ content: async () => card('Общее') });
    expect((await processContentRegistry.describe(HASH, 'voskhod', 'p.test.none'))?.title).toBe('Общее');
  });

  it('запись сущности стёрта — общее содержание вместо пустой карточки', async () => {
    processContentRegistry.register('p.test.erased', { content: async () => null });
    processContentRegistry.registerFallback({ content: async () => card('Общее') });
    expect((await processContentRegistry.describe(HASH, 'voskhod', 'p.test.erased'))?.title).toBe('Общее');
  });
});

describe('помощники карточки содержания', () => {
  it('пустое значение строки сведений не показывается', () => {
    expect(contentFact('Причина', '')).toEqual([]);
    expect(contentFact('Причина', null)).toEqual([]);
    expect(contentFact('Позиций', 0)).toEqual([{ label: 'Позиций', value: '0' }]);
  });

  it('сумма словами принимает актив цепи и число строкой', () => {
    expect(contentMoney('100.0000 RUB')).toBe('100,00 RUB');
    expect(contentMoney('2348.39', 'RUB').replace(/\s/g, ' ')).toBe('2 348,39 RUB');
  });

  it('главная сумма — актив с точностью и символом', () => {
    expect(contentAsset('10000.0000', 'RUB', 4)).toBe('10000.0000 RUB');
    expect(contentAsset('1000.0000 RUB', 'RUB', 4)).toBe('1000.0000 RUB');
    expect(contentAsset(null, 'RUB', 4)).toBeNull();
  });

  it('дата — по Москве, секунды цепи и дата базы', () => {
    expect(contentDay('2026-11-17T21:30:00Z')).toBe('18.11.2026');
    expect(contentDay(null)).toBe('');
    expect(contentDay('не дата')).toBe('');
  });
});
