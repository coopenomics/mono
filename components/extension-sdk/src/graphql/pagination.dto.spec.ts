/**
 * Предел страницы списка приложения (07.12.2026, находка Б13 аудита
 * каталога): как в ядре — страница от 1, размер от 1 до 1000.
 */
import 'reflect-metadata';
import { validate } from 'class-validator';
import { PAGE_LIMIT_MAX, PaginationInputDTO } from './pagination.dto';

const input = (values: Partial<PaginationInputDTO>) => Object.assign(new PaginationInputDTO(), { page: 1, limit: 10, sortOrder: 'ASC' }, values);
const failed = async (values: Partial<PaginationInputDTO>) => (await validate(input(values))).map((e) => e.property);

describe('PaginationInputDTO — предел страницы', () => {
  it('[apps.platform.pagination.happy.01] страница 1 и размер от 1 до 1000 проходят', async () => {
    expect(await failed({})).toEqual([]);
    expect(await failed({ limit: 1 })).toEqual([]);
    expect(await failed({ limit: PAGE_LIMIT_MAX })).toEqual([]);
  });

  it('[apps.platform.pagination.break.01] размер страницы больше 1000, ноль и отрицательный — отказ', async () => {
    expect(await failed({ limit: PAGE_LIMIT_MAX + 1 })).toEqual(['limit']);
    expect(await failed({ limit: 0 })).toEqual(['limit']);
    expect(await failed({ limit: -5 })).toEqual(['limit']);
  });

  it('[apps.platform.pagination.break.02] номер страницы меньше 1 и дробный размер — отказ', async () => {
    expect(await failed({ page: 0 })).toEqual(['page']);
    expect(await failed({ limit: 2.5 })).toEqual(['limit']);
  });

  it('[apps.platform.pagination.side.01] страница и размер не заданы — проходят, действуют значения по умолчанию', async () => {
    const empty = Object.assign(new PaginationInputDTO(), { sortOrder: 'ASC' });
    expect((await validate(empty)).map((e) => e.property)).toEqual([]);
  });
});
