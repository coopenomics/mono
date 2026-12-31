import type { PaginationInputDTO, PaginationResult } from '@coopenomics/extension-kit';
import type {
  FxQuote,
  HoldEdgeAmount,
  HoldTicket,
  IntercoopChangeOp,
  IntercoopNodeRef,
  IntercoopObligationDirection,
  LinkStateNeighbor,
} from '@coopenomics/intercoop';
import type {
  IntercoopHoldRole,
  IntercoopHoldStatus,
  IntercoopReconciliationStatus,
} from '../enums/intercoop.enums';

// ── 1. intercoop_changelog ──────────────────────────────────────────────────

export const INTERCOOP_CHANGELOG_REPOSITORY = Symbol('IntercoopChangelogRepository');

export interface IntercoopChangelogItem {
  seq: string;
  origin_chain_id: string;
  origin_coop: string;
  origin_seq: string;
  hop_count: number;
  max_hops: number;
  app: string;
  entity_type: string;
  entity_key: string;
  op: IntercoopChangeOp;
  dto_version: string;
  payload: Record<string, unknown>;
  payload_hash: string;
  proof: Record<string, unknown> | null;
  origin_sig: string;
  created_at: Date;
}

export type IntercoopChangelogInsert = Omit<IntercoopChangelogItem, 'seq' | 'created_at'> & {
  created_at?: Date;
};

export type IntercoopChangelogLocalDraft = Omit<
  IntercoopChangelogInsert,
  'origin_seq' | 'origin_sig'
>;

export interface IntercoopChangelogCompactionResult {
  deletedCount: number;
  maxDeletedSeq: bigint | null;
}

export interface IntercoopChangelogSnapshotResult {
  seq: bigint;
  items: IntercoopChangelogItem[];
}

export interface IntercoopChangelogRepository {
  insert(entry: IntercoopChangelogInsert): Promise<IntercoopChangelogItem | null>;
  /**
   * Внутри `inTransaction(db, ...)` резервирует монотонный `seq` (`origin_seq = seq`),
   * вызывает `sign(originSeq)` для формирования `origin_sig` и вставляет локальную запись.
   */
  insertLocal(
    draft: IntercoopChangelogLocalDraft,
    sign: (originSeq: bigint) => string,
  ): Promise<IntercoopChangelogItem>;
  /**
   * Внутри `inTransaction(db, ...)` атомарно сохраняет ретранслированную запись
   * (`ON CONFLICT (origin_chain_id, origin_coop, origin_seq) DO NOTHING`) и
   * монотонно продвигает курсор `intercoop_peer_cursors` (`BigInt`).
   */
  insertRelayedWithCursor(
    entry: IntercoopChangelogInsert,
    cursor: { edgeKey: string; app: string; lastSeq: bigint; syncedAt?: Date },
  ): Promise<IntercoopChangelogItem | null>;
  existsByOrigin(originChainId: string, originCoop: string, originSeq: bigint): Promise<boolean>;
  findSince(
    sinceSeq: bigint,
    apps?: string[],
    limit?: number,
    options?: { onlyRelayable?: boolean },
  ): Promise<IntercoopChangelogItem[]>;
  /** Возвращает компактизированный снимок последних живых (`op = 'upsert'`) сущностей. */
  findLatestSnapshot(apps?: string[]): Promise<IntercoopChangelogSnapshotResult>;
  getMinSeq(): Promise<bigint | null>;
  getMaxSeq(): Promise<bigint>;
  deleteOlderThan(cutoff: Date): Promise<number>;
  /**
   * Компактизирует записи старше `cutoff`: удаляет устаревшие версии сущностей и
   * старые маркеры удаления (`op = 'delete'`), сохраняя последнюю живую запись
   * каждого `(app, entity_type, entity_key)` для `/intercoop/snapshot`.
   */
  compactOlderThan(cutoff: Date): Promise<IntercoopChangelogCompactionResult>;
  /** Возвращает число записей в локальном журнале репликации по каждому приложению (для Prometheus). */
  countByApp(): Promise<Record<string, number>>;
  /** Публикует `pg_notify(channel, payload)` после фиксации транзакции. */
  notify(channel: string, payload: string): Promise<void>;
}

// ── 2. intercoop_peer_cursors ───────────────────────────────────────────────

export const INTERCOOP_PEER_CURSOR_REPOSITORY = Symbol('IntercoopPeerCursorRepository');

export interface IntercoopPeerCursorItem {
  edge_key: string;
  app: string;
  last_seq: string;
  last_sync_at: Date | null;
  updated_at: Date;
}

export interface IntercoopPeerCursorRepository {
  find(edgeKey: string, app: string): Promise<IntercoopPeerCursorItem | null>;
  findByEdge(edgeKey: string): Promise<IntercoopPeerCursorItem[]>;
  findAll(): Promise<IntercoopPeerCursorItem[]>;
  upsert(edgeKey: string, app: string, lastSeq: bigint, syncedAt?: Date): Promise<void>;
}

// ── 3. intercoop_graph_state ────────────────────────────────────────────────

export const INTERCOOP_GRAPH_STATE_REPOSITORY = Symbol('IntercoopGraphStateRepository');

export interface IntercoopGraphStateItem {
  node_chain_id: string;
  node_account: string;
  seq: string;
  neighbors: LinkStateNeighbor[];
  signature: string;
  announced_at: Date;
  expires_at: Date;
  updated_at: Date;
}

export interface IntercoopGraphStateRepository {
  findNode(chainId: string, account: string): Promise<IntercoopGraphStateItem | null>;
  findAllActive(now?: Date): Promise<IntercoopGraphStateItem[]>;
  /** Обновляет запись только если входящий `seq` строго больше сохранённого (защита от replay/stale). */
  upsertIfNewer(item: Omit<IntercoopGraphStateItem, 'updated_at'>): Promise<boolean>;
  deleteExpired(now?: Date): Promise<number>;
}

// ── 4. intercoop_holds ──────────────────────────────────────────────────────

export const INTERCOOP_HOLD_REPOSITORY = Symbol('IntercoopHoldRepository');

export interface IntercoopHoldItem {
  hold_id: string;
  role: IntercoopHoldRole;
  status: IntercoopHoldStatus;
  app: string;
  edge_key: string | null;
  resource_key: string;
  qty: string;
  route_nodes: IntercoopNodeRef[];
  route_length: number;
  amounts_by_edge: HoldEdgeAmount[];
  fx_quotes: FxQuote[];
  ticket_json: HoldTicket | null;
  proof_json: Record<string, unknown> | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface IntercoopHoldRepository {
  findById(holdId: string): Promise<IntercoopHoldItem | null>;
  countActiveByEdge(edgeKey: string): Promise<number>;
  countActiveTotal(now?: Date): Promise<number>;
  /** Число активных входящих резервов (`transit` / `target`) от указанного соседа для DoS-лимита. */
  countActiveIncomingByEdge(edgeKey: string, now?: Date): Promise<number>;
  /** Все активные (`reserved`, непросроченные) резервы, затрагивающие ребро `edgeKey`. */
  findActiveForEdge(edgeKey: string, now?: Date): Promise<IntercoopHoldItem[]>;
  create(item: Omit<IntercoopHoldItem, 'created_at' | 'updated_at'>): Promise<IntercoopHoldItem>;
  /** Обновляет реквизиты активного резерва (подписанный `HoldTicket`, `amounts_by_edge`, `expires_at`). */
  updateHoldDetails(
    holdId: string,
    patch: Partial<Pick<IntercoopHoldItem, 'ticket_json' | 'proof_json' | 'amounts_by_edge' | 'fx_quotes' | 'expires_at'>>,
  ): Promise<boolean>;
  transitionStatus(
    holdId: string,
    expectedStatus: IntercoopHoldStatus,
    nextStatus: IntercoopHoldStatus,
    patch?: Partial<Pick<IntercoopHoldItem, 'ticket_json' | 'proof_json'>>,
  ): Promise<boolean>;
  /** Удаляет временный незафиксированный резерв при мгновенном откате Фазы 1. */
  deleteById(holdId: string, expectedStatus?: IntercoopHoldStatus): Promise<boolean>;
  findExpired(now?: Date, limit?: number): Promise<IntercoopHoldItem[]>;
}

// ── 5. intercoop_ledger_entries ─────────────────────────────────────────────

export const INTERCOOP_LEDGER_ENTRY_REPOSITORY = Symbol('IntercoopLedgerEntryRepository');

export interface IntercoopLedgerEntryItem {
  edge_key: string;
  seq: string;
  direction: IntercoopObligationDirection;
  app: string;
  amount: string;
  unit: string;
  op_ref: string;
  doc_hash: string;
  ledger_chain_hash: string;
  reconcile_period_id: string | null;
  block_num: number | null;
  trx_id: string | null;
  created_at: Date;
}

export interface IntercoopLedgerEntryRepository {
  insertIfNotExists(entry: Omit<IntercoopLedgerEntryItem, 'created_at'>): Promise<boolean>;
  findByEdge(edgeKey: string, periodId?: string | null): Promise<IntercoopLedgerEntryItem[]>;
  findPaginatedByEdge(
    filter: { edgeKey: string; periodId?: string | null; app?: string | null },
    options?: PaginationInputDTO,
  ): Promise<PaginationResult<IntercoopLedgerEntryItem>>;
  findByEdgeAndSeq(edgeKey: string, seq: bigint): Promise<IntercoopLedgerEntryItem | null>;
  findByEdgeAndOpRef(edgeKey: string, opRef: string): Promise<IntercoopLedgerEntryItem | null>;
  findLatestByEdge(edgeKey: string): Promise<IntercoopLedgerEntryItem | null>;
  /** Идемпотентно привязывает незакрытые записи диапазона `[fromSeq, toSeq]` к `periodId`. */
  assignPeriod(edgeKey: string, fromSeq: bigint, toSeq: bigint, periodId: string): Promise<number>;
}

// ── 6. intercoop_reconciliations ────────────────────────────────────────────

export const INTERCOOP_RECONCILIATION_REPOSITORY = Symbol('IntercoopReconciliationRepository');

export interface IntercoopReconciliationItem {
  id: string;
  edge_key: string;
  period_id: string;
  status: IntercoopReconciliationStatus;
  from_seq: string;
  to_seq: string;
  expected_ledger_hash: string;
  reconcile_act_hash: string | null;
  outbound_total: string;
  inbound_total: string;
  net_amount: string;
  unit: string;
  settlement_reference: string | null;
  settled_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface IntercoopReconciliationRepository {
  findByEdgeAndPeriod(edgeKey: string, periodId: string): Promise<IntercoopReconciliationItem | null>;
  findByEdge(edgeKey: string): Promise<IntercoopReconciliationItem[]>;
  findPaginatedByEdge(
    filter: { edgeKey: string; status?: IntercoopReconciliationStatus | null },
    options?: PaginationInputDTO,
  ): Promise<PaginationResult<IntercoopReconciliationItem>>;
  findByEdgeAndStatus(
    edgeKey: string,
    status: IntercoopReconciliationStatus,
  ): Promise<IntercoopReconciliationItem[]>;
  findByActHash(edgeKey: string, actHash: string): Promise<IntercoopReconciliationItem | null>;
  hasUnresolvedMismatch(edgeKey: string): Promise<boolean>;
  create(item: Omit<IntercoopReconciliationItem, 'id' | 'created_at' | 'updated_at'>): Promise<IntercoopReconciliationItem>;
  upsertPeriod(
    item: Omit<IntercoopReconciliationItem, 'id' | 'created_at' | 'updated_at'>,
  ): Promise<IntercoopReconciliationItem>;
  updateStatus(
    id: string,
    status: IntercoopReconciliationStatus,
    patch?: Partial<Pick<IntercoopReconciliationItem, 'reconcile_act_hash' | 'settlement_reference' | 'settled_at'>>,
  ): Promise<void>;
}
