import { Logger } from '@nestjs/common';
import {
  QueryNode,
  SelectionNode,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type QueryResult,
  type RootOperationNode,
  type UnknownRow,
} from 'kysely';
import type { AppLiveChange, IAppLiveFeed } from '../ports/extension-ports.module';
import { configureLocalChangePublisher, pendingLocalChanges, type PendingLocalChange } from './transaction';

/** Таблица в ленте изменений: кому положен сигнал о записи в неё. */
export interface LiveTable {
  table: string;
  /** Сигнал только совету. */
  staffOnly?: boolean;
  /** Колонка строки с именем владельца или списком имён: сигнал — им и совету. */
  ownerField?: string;
}

/**
 * Таблицы ленты: список либо поиск по имени. Поиск нужен приложению, которое
 * объявляет таблицы при подъёме своих модулей (`declareLocalTables`), уже после
 * создания соединения с базой.
 */
export type LiveTables = readonly LiveTable[] | ((table: string) => LiveTable | undefined);

/** Куда направляется изменение строки: сразу в ленту либо в очередь до фиксации транзакции. */
export type LiveChangeSink = (change: PendingLocalChange) => void;

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyNode = any;

function tableName(node: AnyNode): string | undefined {
  const table = node?.kind === 'AliasNode' ? node.node : node;
  return table?.kind === 'TableNode' ? table.table?.identifier?.name : undefined;
}

function writtenTable(node: RootOperationNode): string | undefined {
  const any = node as AnyNode;
  if (any.kind === 'InsertQueryNode') return tableName(any.into);
  if (any.kind === 'UpdateQueryNode') return tableName(any.table);
  if (any.kind === 'DeleteQueryNode') return tableName(any.from?.froms?.[0]);
  return undefined;
}

/** Поиск таблицы ленты по имени — из списка или функции. */
export function liveTableLookup(tables: LiveTables): (table: string) => LiveTable | undefined {
  if (typeof tables === 'function') return tables;
  const byName = new Map(tables.map((t) => [t.table, t]));
  return (table) => byName.get(table);
}

/**
 * Сигналы живого обновления по записям в базу приложения — плагин слоя базы
 * ядра (`local-changes.plugin.ts`); механизм перенесён из «Стола заказов»
 * (04.12.2026, 487-50).
 *
 * Запись в объявленную таблицу получает `RETURNING *`, если его нет: по
 * строкам ответа плагин узнаёт ключ и владельца строки. Поэтому запись в
 * такую таблицу возвращает строки, а не счётчик, — так же, как в ядре. Ключ
 * строки — значения первичного ключа таблицы через двоеточие. Сырой `sql`
 * плагин не видит — такую запись публикует её автор.
 */
export class LiveChangesPlugin implements KyselyPlugin {
  private readonly tables = new WeakMap<object, string>();
  private readonly lookup: (table: string) => LiveTable | undefined;

  constructor(
    tables: LiveTables,
    private readonly sink: LiveChangeSink,
    private readonly primaryKeyOf: (table: string) => readonly string[] = () => ['id'],
  ) {
    this.lookup = liveTableLookup(tables);
  }

  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    const table = writtenTable(args.node);
    if (!table || !this.lookup(table)) return args.node;
    this.tables.set(args.queryId, table);
    if ((args.node as AnyNode).returning) return args.node;
    return QueryNode.cloneWithReturning(args.node as AnyNode, [SelectionNode.createSelectAll()]) as RootOperationNode;
  }

  async transformResult(args: PluginTransformResultArgs): Promise<QueryResult<UnknownRow>> {
    const table = this.tables.get(args.queryId);
    if (!table) return args.result;
    const keys = this.primaryKeyOf(table);
    for (const row of args.result.rows ?? []) {
      const primary_key = keys
        .map((column) => row[column])
        .filter((value) => value !== undefined && value !== null)
        .map(String)
        .join(':');
      this.sink({ table, primary_key, row });
    }
    return args.result;
  }
}

/** Сигнал ленты о строке: ключ, адресаты. */
export function changeOf(watched: LiveTable, row: Record<string, unknown>, key?: string): AppLiveChange {
  const change: AppLiveChange = { table: watched.table };
  const primary = key ?? (row.id !== undefined && row.id !== null ? String(row.id) : '');
  if (primary) change.key = primary;
  if (watched.staffOnly) change.staffOnly = true;
  const owner = watched.ownerField ? row[watched.ownerField] : undefined;
  // Поле владельца — имя пайщика либо список имён: сигнал получает каждый.
  const owners = (Array.isArray(owner) ? owner : [owner]).filter((name): name is string => typeof name === 'string' && name !== '');
  if (owners.length > 0) change.owners = owners;
  return change;
}

/**
 * Приёмник изменений для плагина: вне транзакции сигнал публикуется в ленту
 * сразу, внутри `inTransaction` копится и публикуется после фиксации — стол по нему
 * читает уже записанное, откаченная запись сигнала не даёт. Сбой сигнала
 * запись не роняет: данные уже в базе.
 */
export function liveChangeSink(tables: LiveTables, live: () => IAppLiveFeed | null, name = 'AppLive'): LiveChangeSink {
  const lookup = liveTableLookup(tables);
  const logger = new Logger(name);
  const publish = (change: PendingLocalChange): void => {
    const watched = lookup(change.table);
    const feed = live();
    if (!watched || !feed) return;
    feed.publish([changeOf(watched, change.row, change.primary_key)]).catch((error: unknown) => {
      logger.warn(`сигнал обновления ${change.table} не отправлен: ${(error as Error).message}`);
    });
  };
  configureLocalChangePublisher(publish);
  return (change) => {
    const pending = pendingLocalChanges.getStore();
    if (pending) pending.push(change);
    else publish(change);
  };
}
