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

/** Таблица в ленте изменений: кому положен сигнал о записи в неё. */
export interface LiveTable {
  table: string;
  /** Сигнал только совету. */
  staffOnly?: boolean;
  /** Колонка строки с учётным именем владельца: сигнал — ему и совету. */
  ownerField?: string;
}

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

/**
 * Сигналы живого обновления по записям в базу приложения — как плагин слоя
 * базы ядра (`local-changes.plugin.ts`).
 *
 * Запись в объявленную таблицу получает `RETURNING *`, если его нет: по
 * строкам ответа плагин узнаёт ключ и владельца строки. Поэтому запись в
 * такую таблицу возвращает строки, а не счётчик, — так же, как в ядре.
 * Сигнал передаётся порту ядра `liveFeed` после выполнения запроса; сбой
 * сигнала запись не роняет: данные уже в базе.
 */
export class LiveChangesPlugin implements KyselyPlugin {
  private readonly logger: Logger;
  private readonly tables = new WeakMap<object, LiveTable>();
  private readonly watched: Map<string, LiveTable>;

  constructor(
    tables: LiveTable[],
    private readonly live: () => IAppLiveFeed | null,
    name = 'AppLive',
  ) {
    this.watched = new Map(tables.map((t) => [t.table, t]));
    this.logger = new Logger(name);
  }

  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    const table = writtenTable(args.node);
    const watched = table ? this.watched.get(table) : undefined;
    if (!watched) return args.node;
    this.tables.set(args.queryId, watched);
    if ((args.node as AnyNode).returning) return args.node;
    return QueryNode.cloneWithReturning(args.node as AnyNode, [SelectionNode.createSelectAll()]) as RootOperationNode;
  }

  async transformResult(args: PluginTransformResultArgs): Promise<QueryResult<UnknownRow>> {
    const watched = this.tables.get(args.queryId);
    const live = this.live();
    if (!watched || !live) return args.result;
    const changes = (args.result.rows ?? []).map((row) => changeOf(watched, row));
    if (changes.length > 0) {
      live.publish(changes.slice(0, 50)).catch((error: unknown) => {
        this.logger.warn(`сигнал обновления ${watched.table} не отправлен: ${(error as Error).message}`);
      });
    }
    return args.result;
  }
}

/** Сигнал о строке: ключ, адресаты. */
export function changeOf(watched: LiveTable, row: UnknownRow): AppLiveChange {
  const change: AppLiveChange = { table: watched.table };
  if (row.id !== undefined && row.id !== null) change.key = String(row.id);
  if (watched.staffOnly) change.staffOnly = true;
  const owner = watched.ownerField ? row[watched.ownerField] : undefined;
  if (typeof owner === 'string' && owner) change.owners = [owner];
  return change;
}
