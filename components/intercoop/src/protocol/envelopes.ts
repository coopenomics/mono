/**
 * Типы конвертов и примитивов межузлового протокола Федерации v4.0.
 *
 * Поля JSON-конвертов протокола строго в `snake_case`; денежные величины
 * передаются явной парой `{ amount, unit }` со строкой фиксированной точности
 * без `number`/`float` (FR41); счётчики `seq` передаются десятичными строками
 * (`BigInt`-безопасно).
 */

/** Статус федеративной связи (ребра) в межузловом протоколе и UI. */
export enum IntercoopLinkStatus {
  PROPOSED = 'proposed',
  ACTIVE = 'active',
  DEGRADED = 'degraded',
  PAUSED = 'paused',
  SUSPENDED = 'suspended',
  CLOSED = 'closed',
}

/** Режим аттестации манифеста совместимости контрактов на ребре. */
export enum IntercoopManifestMode {
  ANO_SIGNED = 'ano_signed',
  PINNED_CUSTOM = 'pinned_custom',
}

/** Операция в журнале репликации `intercoop_changelog`. */
export enum IntercoopChangeOp {
  UPSERT = 'upsert',
  DELETE = 'delete',
}

/** Направление обязательства в двусторонней книге ребра. */
export enum IntercoopObligationDirection {
  OUTBOUND = 'outbound',
  INBOUND = 'inbound',
}

/** Поддерживаемые форматы комплекта документа Фабрики подписей (1.x / 2.x). */
export enum IntercoopDocumentFormatVersion {
  V1 = '1.x',
  V2 = '2.x',
}

/** Глобальный идентификатор узла кооператива без публичного ключа (FR9). */
export interface IntercoopNodeRef {
  /** 64-символьный hex `chain_id` подсети COOPOS. */
  chain_id: string;
  /** Имя аккаунта кооператива в цепи (`eosio::name`). */
  account: string;
}

/**
 * Денежная сумма в государственной учётной валюте ребра (FR41).
 * Строка фиксированной точности (например `"1500.0000"`) без `number`/`float`.
 */
export interface MoneyAmount {
  amount: string;
  /** Код государственной валюты / учётной единицы, например `"RUB"`, `"KZT"`. */
  unit: string;
}

/**
 * Зафиксированная котировка курса конвертации (FR41).
 * В Фазе 1 `getConversionRate` возвращает курс `"1"` для однородных валют;
 * структура совместима с локальным `fxoracle` Фазы 2 без смены версии v1.
 */
export interface FxQuote {
  from_unit: string;
  to_unit: string;
  /** Десятичная строка курса конвертации (например `"1"` или `"92.450000"`). */
  rate: string;
  /** Момент фиксации курса (ISO-8601 UTC). */
  quoted_at: string;
  /** Срок действия котировки (ISO-8601 UTC). */
  valid_until: string;
  /** Идентификатор источника курса (например `"identity"` в Фазе 1 или `"fxoracle"` в Фазе 2). */
  oracle_source: string;
  /** Необязательная криптографическая подпись котировки. */
  signature?: string;
}

/** Зарезервированная сумма обязательства на конкретном ребре маршрута. */
export interface HoldEdgeAmount {
  /** `edge_key` (64 hex) ребра маршрута. */
  edge: string;
  amount: string;
  unit: string;
}

/** Подпись узла на `HoldTicket` при обратном проходе Фазы 1 резерва. */
export interface HoldSignature {
  chain_id: string;
  account: string;
  signature: string;
  signed_at: string;
}

/**
 * Токен двухфазного каскадного резерва `HoldTicket` (FR21–FR24, FR41).
 * Выпускается владельцем ресурса после атомарной блокировки и подписывается
 * каждым узлом вдоль маршрута `route_nodes`.
 */
export interface HoldTicket {
  hold_id: string;
  app: string;
  route_nodes: IntercoopNodeRef[];
  route_length: number;
  resource_key: string;
  /** Количество резервируемого ресурса десятичной строкой. */
  qty: string;
  amounts_by_edge: HoldEdgeAmount[];
  fx_quotes: FxQuote[];
  /** Момент истечения резерва (ISO-8601 UTC, по умолчанию TTL 10 мин). */
  expires_at: string;
  signatures: HoldSignature[];
}

/**
 * Конверт репликации каталогов и статусов `intercoop_changelog` (FR16, FR17).
 * Не содержит ORM-сущностей и анкетных ПДн пайщиков-физлиц.
 */
export interface ChangelogEnvelope {
  /** Локальный монотонный порядковый номер на узле-источнике выдачи (decimal bigint string). */
  seq: string;
  origin_coop: string;
  origin_chain_id: string;
  /** Оригинальный порядковый номер на узле-авторе изменения (decimal bigint string). */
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
  created_at: string;
}

/** Описание прямого соседа в объявлении топологии `LinkStateAnnouncement`. */
export interface LinkStateNeighbor {
  peer: string;
  peer_chain_id: string;
  status: IntercoopLinkStatus;
  apps: string[];
}

/** Подписанное объявление топологии узла для карты графа федерации (FR15). */
export interface LinkStateAnnouncement {
  coop: string;
  chain_id: string;
  neighbors: LinkStateNeighbor[];
  /** Монотонный номер объявления (decimal bigint string). */
  seq: string;
  timestamp: string;
  sig: string;
}

/** Сведения об одной электронной подписи в комплекте документа. */
export interface DocumentSignatureEntry {
  id?: number;
  signer: string;
  public_key: string;
  signature: string;
  signed_at: string;
  signed_hash: string;
  meta?: string;
}

/**
 * Полный content-addressed комплект подписанного документа по стандарту
 * Фабрики подписей (`GET /intercoop/documents/:hash`, заморожен с v1, FR33).
 */
export interface DocumentBundle {
  format_version: IntercoopDocumentFormatVersion;
  doc_hash: string;
  meta: Record<string, unknown>;
  html_base64?: string;
  sig_file_base64?: string;
  pdf_base64?: string;
  signatures: DocumentSignatureEntry[];
}

/** Публичные сведения о федеративном приложении в `/.well-known`. */
export interface WellKnownAppDescriptor {
  app: string;
  dto_versions: string[];
}

/** Публичные реквизиты юридического лица кооператива в `/.well-known`. */
export interface WellKnownOrganizationMeta {
  short_name?: string;
  full_name?: string;
  country?: string;
  inn?: string;
  ogrn?: string;
}

/**
 * Динамический дескриптор узла `GET /.well-known/coopenomics-intercoop.json`
 * (заморожен с v1, FR2, NFR17).
 */
export interface WellKnownIntercoopDescriptor {
  protocol_min: number;
  protocol_max: number;
  chain_id: string;
  account: string;
  public_rpc_url: string;
  api_base_url: string;
  manifest_mode: IntercoopManifestMode;
  manifest_hash: string;
  apps: WellKnownAppDescriptor[];
  organization?: WellKnownOrganizationMeta;
}
