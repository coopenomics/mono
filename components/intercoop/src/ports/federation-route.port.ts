import type { HoldTicket, IntercoopNodeRef, MoneyAmount } from '../protocol/envelopes';

/**
 * Исходящий порт `FEDERATION_ROUTE_PORT` (`federation.route`, FR21–FR25, FR38).
 *
 * Реализует предметно-нейтральный двухфазный каскадный резерв
 * (`reserve → HoldTicket → commit / release`) и отправку адресных предметных
 * команд (`sendCommand`) по вычисленному маршруту графа произвольной длины.
 */

export interface FederationReserveInput {
  /** Идемпотентный идентификатор операции резерва (UUID или 64 hex). */
  hold_id: string;
  /** Целевой кооператив — владелец ресурса. */
  target: IntercoopNodeRef;
  /** Имя федеративного приложения (`eosio::name`). */
  app: string;
  /** Ключ ресурса в предметной модели приложения (например `offer_hash`). */
  resource_key: string;
  /** Количество резервируемого ресурса десятичной строкой. */
  qty: string;
  /** Стоимость операции в паре `{ amount, unit }` без `float` (FR41). */
  amount: MoneyAmount;
  /** Дополнительные несекретные параметры резерва без анкетных ПДн. */
  metadata?: Record<string, unknown>;
}

export interface FederationCommitInput {
  hold_id: string;
  app: string;
  /** Доказательство локальной фиксации на инициаторе (tx_id, хэш заказа и т. п.). */
  proof: Record<string, unknown>;
  /** Хэш подписанного документа инициатора (например Заявления 1110), если требуется. */
  document_hash?: string;
}

export interface FederationCommitResult {
  hold_id: string;
  committed: boolean;
  /** Состав маршрута, по которому прошла транзитная и целевая фиксация. */
  route_nodes: IntercoopNodeRef[];
  route_length: number;
  /** Ответ целевого приложения (без ПДн). */
  target_result?: Record<string, unknown>;
}

export interface FederationReleaseInput {
  hold_id: string;
  app: string;
  reason?: string;
}

export interface FederationReleaseResult {
  hold_id: string;
  released: boolean;
}

export interface FederationSendCommandInput {
  /** Идемпотентный идентификатор команды. */
  command_id: string;
  target: IntercoopNodeRef;
  app: string;
  command_type: string;
  /** Тело предметной команды без анкетных ПДн пайщиков-физлиц. */
  payload: Record<string, unknown>;
}

export interface FederationSendCommandResult {
  command_id: string;
  accepted: boolean;
  route_nodes: IntercoopNodeRef[];
  route_length: number;
  response?: Record<string, unknown>;
}

export interface IFederationRoutePort {
  /** Фаза 1: синхронный каскадный резерв ресурса и лимитов сальдо по маршруту → `HoldTicket`. */
  reserve(input: FederationReserveInput): Promise<HoldTicket>;

  /** Фаза 2: подтверждение резерва с транзитной и целевой фиксацией по маршруту. */
  commit(input: FederationCommitInput): Promise<FederationCommitResult>;

  /** Досрочное освобождение резерва до фиксации. */
  release(input: FederationReleaseInput): Promise<FederationReleaseResult>;

  /** Отправка адресной предметной команды целевому кооперативу по маршруту графа. */
  sendCommand(input: FederationSendCommandInput): Promise<FederationSendCommandResult>;
}

/** Имя удалённого порта в `REMOTE_PORTS` и `coopenomics.ports`. */
export const FEDERATION_ROUTE_REMOTE_PORT = 'federation.route' as const;

/** Методы удалённого порта `federation.route`. */
export const FEDERATION_ROUTE_PORT_METHODS = ['reserve', 'commit', 'release', 'sendCommand'] as const;

/** DI-токен исходящего порта маршрутизации и двухфазного резерва федерации. */
export const FEDERATION_ROUTE_PORT = Symbol.for('Intercoop.Port.Route');
