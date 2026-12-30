import type { ActionDomainInterface } from '../interfaces/action-domain.interface';
import type {
  ActionFilterDomainInterface,
  PaginatedResultDomainInterface,
} from '../interfaces/parser-config-domain.interface';

/**
 * Порт для репозитория действий блокчейна
 */
export interface ActionRepositoryPort {
  /**
   * Сохранение действия
   */
  save(action: Omit<ActionDomainInterface, 'id' | 'created_at'>): Promise<ActionDomainInterface>;

  /**
   * Получение действий с фильтрацией и пагинацией
   */
  findMany(
    filter: ActionFilterDomainInterface,
    page: number,
    limit: number
  ): Promise<PaginatedResultDomainInterface<ActionDomainInterface>>;

  /**
   * Последнее действие под фильтр без подсчёта общего числа строк
   */
  findLast?(filter: ActionFilterDomainInterface): Promise<ActionDomainInterface | null>;

  /**
   * Пакетная выборка действий по списку хэшей пакетов (`data->>'package'`), от свежих блоков к старым
   */
  findByPackages?(account: string, name: string, packages: string[]): Promise<ActionDomainInterface[]>;

  /**
   * Получение действия по ID
   */
  findById(id: string): Promise<ActionDomainInterface | null>;

  /**
   * Действия одной транзакции в порядке исполнения. Идентификатор сравнивается без
   * учёта регистра: в журнале он хранится заглавными, а приходит из GraphQL/цепи по-разному.
   */
  findByTransactionId(transactionId: string): Promise<ActionDomainInterface[]>;

  /**
   * Удаление действий после указанного блока
   */
  deleteAfterBlock(blockNum: number): Promise<void>;

  /**
   * Получение общего количества действий
   */
  count(): Promise<number>;

  /**
   * Получение последнего действия по номеру блока
   */
  findLastByBlock(): Promise<ActionDomainInterface | null>;

  /**
   * Поиск действий с флагом repeat = true
   */
  findRepeatableActions(): Promise<ActionDomainInterface[]>;

  /**
   * Сброс флага repeat для указанного действия
   */
  resetRepeatFlag(id: string): Promise<void>;
}

// Экспорт символа для внедрения зависимостей
export const ACTION_REPOSITORY_PORT = Symbol('ActionRepositoryPort');
