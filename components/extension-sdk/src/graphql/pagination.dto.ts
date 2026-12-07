import { Field, InputType, Int, ObjectType } from '@nestjs/graphql';
import { IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { validationMessage } from './validation-message';

/**
 * Допустимое поле сортировки: имя из латиницы, цифр и подчёркивания и, по
 * желанию, направление через двоеточие (`created_at:desc`). Поле попадает в
 * `ORDER BY` строкой, и любой другой символ открывал бы подстановку SQL.
 * Какая колонка разрешена, решает репозиторий по своему списку; здесь
 * отсекается всё, что именем колонки быть не может. Пустая строка — «без
 * сортировки»: репозиторий берёт порядок по умолчанию.
 */
/** Направления сортировки списка. */
export const SORT_ORDERS = ['ASC', 'DESC'] as const;

/** Наибольший размер страницы — как в ядре. */
export const PAGE_LIMIT_MAX = 1000;

export const SORT_FIELD_PATTERN = /^([A-Za-z_][A-Za-z0-9_]*(:(asc|desc))?)?$/i;

/** Входные параметры для пагинации и сортировки. */
@InputType('PaginationInput')
export class PaginationInputDTO {
  @Field(() => Int, { description: 'Номер страницы', defaultValue: 1 })
  // Пустое значение допустимо: часть входов ядра наследует пагинацию и не
  // задаёт её вовсе, порядок по умолчанию даёт PaginationUtils (blackbox
  // 07.12.2026: без IsOptional отказ 422 получили списки Благороста и журнала
  // расширений).
  @IsOptional()
  @IsInt({ message: validationMessage('kit.pagination.invalidPage') })
  @Min(1, { message: validationMessage('kit.pagination.invalidPage') })
  page!: number;

  /**
   * Предел — как в ядре (`PaginationUtils.validatePaginationOptions`): без него
   * приложение выполняло запрос страницы любой длины целиком (находка Б13
   * аудита каталога, 07.12.2026).
   */
  @Field(() => Int, { description: 'Количество элементов на странице', defaultValue: 10 })
  @IsOptional()
  @IsInt({ message: validationMessage('kit.pagination.invalidLimit') })
  @Min(1, { message: validationMessage('kit.pagination.invalidLimit') })
  @Max(PAGE_LIMIT_MAX, { message: validationMessage('kit.pagination.invalidLimit') })
  limit!: number;

  @Field(() => String, { nullable: true, description: 'Ключ сортировки (например, "name")' })
  @IsOptional()
  @Matches(SORT_FIELD_PATTERN, { message: validationMessage('kit.pagination.invalidSortField') })
  sortBy?: string;

  @Field(() => String, {
    description: 'Направление сортировки ("ASC" или "DESC")',
    defaultValue: 'ASC',
  })
  // Иное направление отклоняется на входе: до 25.09.2026 оно доходило до
  // ORDER BY в списках Стола заказов и роняло их ошибкой 500 (C28-80).
  @IsOptional()
  @IsIn([...SORT_ORDERS], { message: validationMessage('kit.pagination.invalidSortOrder') })
  sortOrder!: (typeof SORT_ORDERS)[number];
}

/** Результат пагинации (универсальный для TypeScript). */
export class PaginationResult<T> {
  items!: T[];
  totalCount!: number;
  totalPages!: number;
  currentPage!: number;
}

/**
 * Тип GraphQL результата пагинации `<name>PaginationResult`.
 *
 * Имя типа задаёт владелец списка. У приложения имя начинается с его
 * приставки (`PaginatedKuDecisions`): типы списков приложения принадлежат ему
 * одному и с ядром совпадать не должны.
 *
 * @param ItemType - класс элемента списка
 * @param name - имя объекта GraphQL без суффикса `PaginationResult`
 */
export function createPaginationResult<T>(ItemType: new (...args: any[]) => T, name: string) {
  @ObjectType(`${name}PaginationResult`, { isAbstract: true })
  abstract class PaginationResult {
    @Field(() => [ItemType], { description: 'Элементы текущей страницы' })
    items!: T[];

    @Field(() => Int, { description: 'Общее количество элементов' })
    totalCount!: number;

    @Field(() => Int, { description: 'Общее количество страниц' })
    totalPages!: number;

    @Field(() => Int, { description: 'Текущая страница' })
    currentPage!: number;
  }
  return PaginationResult;
}
