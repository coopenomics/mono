import { DomainError } from '../errors/domain-error';
import { PaginationInputDTO, PaginationResult, SORT_FIELD_PATTERN, SORT_ORDERS } from '@coopenomics/extension-sdk/graphql';

/**
 * Вход пагинации и тип результата списка — общие типы схемы платформы,
 * объявлены в SDK (`@coopenomics/extension-sdk/graphql`): ядро и приложения
 * отдают их одним определением. Здесь — помощники каркаса поверх них.
 */
export {
  PaginationInputDTO,
  PaginationResult,
  createPaginationResult,
  SORT_FIELD_PATTERN,
} from '@coopenomics/extension-sdk/graphql';

/**
 * Сборка `PaginationResult<U>` для consumer'ов, читающих через порт innercoop
 * (нет своего Repository.findAndCount, доступен только raw `{items, totalCount}`).
 *
 * Зачем: вычисление `totalPages`/`currentPage` из `PaginationInputDTO` — общая
 * детерминированная логика; дублировать её в каждом consumer'е = canon-долг.
 */
export function buildPaginationResult<T, U>(
  raw: { items: T[]; totalCount: number },
  options: PaginationInputDTO | undefined,
  mapItem: (it: T) => U,
): PaginationResult<U> {
  const limit = options?.limit;
  const page = options?.page != null ? Math.max(1, options.page) : 1;
  const totalPages = limit != null && limit > 0 ? Math.max(1, Math.ceil(raw.totalCount / limit)) : 1;
  return {
    items: raw.items.map(mapItem),
    totalCount: raw.totalCount,
    totalPages,
    currentPage: page,
  };
}

/**
 * Расчёт параметров пагинации для репозиториев, считающих выборку сами
 * (TypeORM `findAndCount` и прямой SQL).
 *
 * Типизирован на `PaginationInputDTO`, но принимает любой объект той же формы:
 * связь структурная, номинального `implements` между пакетом и ядром нет.
 */
export class PaginationUtils {
  /** Собрать результат из выборки репозитория и параметров запроса. */
  static createPaginationResult<T>(
    items: T[],
    totalCount: number,
    options: PaginationInputDTO
  ): PaginationResult<T> {
    const { page = 1, limit = 10 } = options;
    const totalPages = Math.ceil(totalCount / limit);

    return {
      items,
      totalCount,
      totalPages,
      currentPage: page,
    };
  }

  /** Перевести номер страницы в `LIMIT`/`OFFSET`. */
  static getSqlPaginationParams(options: PaginationInputDTO): { limit: number; offset: number } {
    const { page = 1, limit = 10 } = options;
    const offset = (page - 1) * limit;

    return {
      limit,
      offset,
    };
  }

  /**
   * Проверить параметры и подставить умолчания.
   *
   * Верхняя граница `limit` — защита от выгрузки всей таблицы одним запросом,
   * поэтому проверка живёт здесь, а не в каждом репозитории.
   */
  static validatePaginationOptions(options: PaginationInputDTO): PaginationInputDTO {
    const { page = 1, limit = 10, sortBy, sortOrder = 'ASC' } = options;

    if (page < 1) {
      throw DomainError.badRequest('KIT_PAGE_NUMBER_INVALID');
    }

    if (limit < 1 || limit > 1000) {
      throw DomainError.badRequest('KIT_PAGE_LIMIT_INVALID');
    }

    if (!SORT_ORDERS.includes(sortOrder)) {
      throw DomainError.badRequest('KIT_SORT_ORDER_INVALID');
    }

    if (sortBy !== undefined && sortBy !== null && !SORT_FIELD_PATTERN.test(sortBy)) {
      throw DomainError.badRequest('KIT_SORT_FIELD_INVALID');
    }

    return {
      page,
      limit,
      sortBy,
      sortOrder,
    };
  }
}

/**
 * Канон-конверсия `PaginationInputDTO` → `{limit, offset, sortBy, sortOrder}`
 * для адаптеров портов innercoop / внешних read API, не принимающих page-form.
 */
export function paginationInputToOffset(options?: PaginationInputDTO): {
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortOrder?: 'ASC' | 'DESC';
} {
  const limit = options?.limit;
  const page = options?.page != null ? Math.max(1, options.page) : 1;
  const offset = limit != null ? (page - 1) * limit : undefined;
  return {
    limit,
    offset,
    sortBy: options?.sortBy,
    sortOrder: options?.sortOrder,
  };
}
