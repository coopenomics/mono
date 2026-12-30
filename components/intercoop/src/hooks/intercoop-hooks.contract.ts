import type { IntercoopErrorCode } from '../errors/intercoop-error-codes';
import type {
  ChangelogEnvelope,
  IntercoopLinkStatus,
  IntercoopNodeRef,
  MoneyAmount,
} from '../protocol/envelopes';

/**
 * Контракт входящего порта хуков контейнерного приложения `intercoop-hooks` (FR38).
 *
 * Приложение объявляет в `package.json`:
 *   - `coopenomics.provides: ["intercoop-hooks"]`
 *   - `coopenomics.federation: { app, dtoVersions, ports, hooks }`
 *
 * Ядро вызывает хуки через посредника оркестратора
 * `AppsCatalogHttpService.callAppPort('intercoop-hooks', method, [payload], packageId, timeoutMs)`.
 */

/** Имя порта приложения-поставщика в `coopenomics.provides` и посреднике оркестратора. */
export const INTERCOOP_HOOKS_APP_PORT_NAME = 'intercoop-hooks' as const;

/** Открытые методы порта `intercoop-hooks`. */
export const INTERCOOP_HOOKS_METHODS = ['onSync', 'onRoute', 'onClearingEvent'] as const;

export type IntercoopHookMethod = (typeof INTERCOOP_HOOKS_METHODS)[number];

/** Жёсткий локальный таймаут `onRoute('reserve')` (NFR2, ARCH §Communication Patterns). */
export const INTERCOOP_HOOK_RESERVE_TIMEOUT_MS = 500;

/** Таймаут `onRoute('transitCommit' | 'commit')` с учётом подписи и `SOVIET_ROBOT_PORT`. */
export const INTERCOOP_HOOK_COMMIT_TIMEOUT_MS = 15_000;

/** Таймаут по умолчанию для остальных хуков (`onSync`, `release`, `compensate`, `command`, `onClearingEvent`). */
export const INTERCOOP_HOOK_DEFAULT_TIMEOUT_MS = 5_000;

// ── 1. onSync: change | snapshot ──────────────────────────────────────────

export interface IntercoopSyncChangePayload {
  kind: 'change';
  envelope: ChangelogEnvelope;
}

export interface IntercoopSyncSnapshotPayload {
  kind: 'snapshot';
  app: string;
  peer: IntercoopNodeRef;
  seq: string;
  items: ChangelogEnvelope[];
}

export type IntercoopSyncHookPayload = IntercoopSyncChangePayload | IntercoopSyncSnapshotPayload;

export interface IntercoopSyncHookResult {
  applied: boolean;
  /** Число применённых записей (для `snapshot`). */
  applied_count?: number;
}

// ── 2. onRoute: reserve | transitCommit | commit | release | compensate | command

export interface IntercoopRouteReservePayload {
  kind: 'reserve';
  hold_id: string;
  app: string;
  initiator: IntercoopNodeRef;
  route_nodes: IntercoopNodeRef[];
  route_length: number;
  resource_key: string;
  qty: string;
  amount: MoneyAmount;
  expires_at: string;
  metadata?: Record<string, unknown>;
}

export interface IntercoopRouteTransitCommitPayload {
  kind: 'transitCommit';
  hold_id: string;
  app: string;
  route_nodes: IntercoopNodeRef[];
  route_length: number;
  from_peer: IntercoopNodeRef;
  to_peer: IntercoopNodeRef;
  amount: MoneyAmount;
  proof: Record<string, unknown>;
  document_hash?: string;
}

export interface IntercoopRouteCommitPayload {
  kind: 'commit';
  hold_id: string;
  app: string;
  route_nodes: IntercoopNodeRef[];
  route_length: number;
  initiator: IntercoopNodeRef;
  amount: MoneyAmount;
  proof: Record<string, unknown>;
  document_hash?: string;
}

export interface IntercoopRouteReleasePayload {
  kind: 'release';
  hold_id: string;
  app: string;
  reason?: string;
}

export interface IntercoopRouteCompensatePayload {
  kind: 'compensate';
  hold_id: string;
  app: string;
  reason_code: IntercoopErrorCode;
  message: string;
}

export interface IntercoopRouteCommandPayload {
  kind: 'command';
  command_id: string;
  app: string;
  command_type: string;
  sender: IntercoopNodeRef;
  route_nodes: IntercoopNodeRef[];
  route_length: number;
  payload: Record<string, unknown>;
}

export type IntercoopRouteHookPayload =
  | IntercoopRouteReservePayload
  | IntercoopRouteTransitCommitPayload
  | IntercoopRouteCommitPayload
  | IntercoopRouteReleasePayload
  | IntercoopRouteCompensatePayload
  | IntercoopRouteCommandPayload;

export interface IntercoopRouteHookResult {
  ok: boolean;
  code?: IntercoopErrorCode;
  message?: string;
  /** Свободный ответ приложения (например `proof` транзитного узла или ответ команды) без ПДн. */
  data?: Record<string, unknown>;
}

// ── 3. onClearingEvent: linkStateChanged | periodClosed ───────────────────

export interface IntercoopClearingLinkStateChangedPayload {
  kind: 'linkStateChanged';
  edge_key: string;
  peer: IntercoopNodeRef;
  previous_status: IntercoopLinkStatus;
  status: IntercoopLinkStatus;
  reason_code?: string;
  enabled_apps: string[];
  changed_at: string;
}

export interface IntercoopClearingPeriodClosedPayload {
  kind: 'periodClosed';
  edge_key: string;
  peer: IntercoopNodeRef;
  period_id: string;
  reconcile_act_hash: string;
  ledger_chain_hash: string;
  closed_at: string;
}

export type IntercoopClearingEventHookPayload =
  | IntercoopClearingLinkStateChangedPayload
  | IntercoopClearingPeriodClosedPayload;

export interface IntercoopClearingEventHookResult {
  acknowledged: boolean;
}

/**
 * Контракт, который реализует контейнерное приложение для приёма входящих
 * вызовов федерации (`intercoop-hooks`).
 */
export interface IIntercoopHooksProvider {
  onSync(payload: IntercoopSyncHookPayload): Promise<IntercoopSyncHookResult>;
  onRoute(payload: IntercoopRouteHookPayload): Promise<IntercoopRouteHookResult>;
  onClearingEvent(payload: IntercoopClearingEventHookPayload): Promise<IntercoopClearingEventHookResult>;
}

/**
 * Контракт диспетчера ядра для адресного вызова хуков приложения по имени `app`
 * (`app → packageId` через `AppRegistriesService`).
 */
export interface IIntercoopHooksDispatcher {
  dispatchSync(app: string, payload: IntercoopSyncHookPayload): Promise<IntercoopSyncHookResult>;
  dispatchRoute(app: string, payload: IntercoopRouteHookPayload): Promise<IntercoopRouteHookResult>;
  dispatchClearingEvent(
    app: string,
    payload: IntercoopClearingEventHookPayload,
  ): Promise<IntercoopClearingEventHookResult>;
}

/** DI-токен диспетчера обратных хуков контейнерных приложений федерации. */
export const INTERCOOP_HOOKS_DISPATCHER = Symbol.for('Intercoop.HooksDispatcher');
