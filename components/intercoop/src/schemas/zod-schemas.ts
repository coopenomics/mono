import { z } from 'zod';
import { IntercoopErrorCode } from '../errors/intercoop-error-codes';
import {
  IntercoopChangeOp,
  IntercoopDocumentFormatVersion,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  IntercoopObligationDirection,
} from '../protocol/envelopes';
import { COMPATIBILITY_MANIFEST_SCHEMA_VERSION } from '../protocol/manifest';
import {
  FEDERATION_APP_NAME_RE,
  FEDERATION_DTO_VERSION_RE,
  FEDERATION_HOOK_NAMES,
  FEDERATION_REMOTE_PORT_NAMES,
} from '../protocol/federation-manifest';

/** Базовые скалярные валидаторы протокола `intercoop` v1. */
export const hex64Schema = z.string().regex(/^[0-9a-f]{64}$/i, 'Ожидается 64-символьный SHA-256 hex');
export const eosioNameSchema = z.string().regex(/^[a-z1-5.]{1,12}$/, 'Ожидается корректное имя аккаунта COOPOS (1..12 символов)');
export const decimalStringSchema = z.string().regex(/^\d+(?:\.\d+)?$/, 'Ожидается неотрицательное десятичное число строкой');
export const unsignedBigIntStringSchema = z.string().regex(/^\d+$/, 'Ожидается неотрицательное целое число строкой (bigint)');
export const isoDateTimeSchema = z.string().datetime({ offset: true });
export const unitCodeSchema = z.string().regex(/^[A-Z]{2,12}$/, 'Ожидается код валюты/единицы (2..12 заглавных латинских букв)');

export const intercoopLinkStatusSchema = z.nativeEnum(IntercoopLinkStatus);
export const intercoopManifestModeSchema = z.nativeEnum(IntercoopManifestMode);
export const intercoopChangeOpSchema = z.nativeEnum(IntercoopChangeOp);
export const intercoopObligationDirectionSchema = z.nativeEnum(IntercoopObligationDirection);
export const intercoopDocumentFormatVersionSchema = z.nativeEnum(IntercoopDocumentFormatVersion);
export const intercoopErrorCodeSchema = z.nativeEnum(IntercoopErrorCode);

/** Ссылка на узел `(chain_id, account)` без публичного ключа (FR9). */
export const intercoopNodeRefSchema = z
  .object({
    chain_id: hex64Schema,
    account: eosioNameSchema,
  })
  .strict();

/** Денежная сумма `{ amount, unit }` фиксированной точности без float (FR41). */
export const moneyAmountSchema = z
  .object({
    amount: decimalStringSchema,
    unit: unitCodeSchema,
  })
  .strict();

/** Котировка курса конвертации (FR41). */
export const fxQuoteSchema = z
  .object({
    from_unit: unitCodeSchema,
    to_unit: unitCodeSchema,
    rate: decimalStringSchema,
    quoted_at: isoDateTimeSchema,
    valid_until: isoDateTimeSchema,
    oracle_source: z.string().min(1).max(64),
    signature: z.string().min(1).optional(),
  })
  .strict();

/** Зарезервированная сумма обязательства на ребре. */
export const holdEdgeAmountSchema = z
  .object({
    edge: hex64Schema,
    amount: decimalStringSchema,
    unit: unitCodeSchema,
  })
  .strict();

/** Подпись узла на `HoldTicket`. */
export const holdSignatureSchema = z
  .object({
    chain_id: hex64Schema,
    account: eosioNameSchema,
    signature: z.string().min(1),
    signed_at: isoDateTimeSchema,
  })
  .strict();

/** Токен двухфазного каскадного резерва `HoldTicket`. */
export const holdTicketSchema = z
  .object({
    hold_id: z.string().min(1).max(128),
    app: eosioNameSchema,
    route_nodes: z.array(intercoopNodeRefSchema).min(2),
    route_length: z.number().int().min(1),
    resource_key: z.string().min(1).max(256),
    qty: decimalStringSchema,
    amounts_by_edge: z.array(holdEdgeAmountSchema).min(1),
    fx_quotes: z.array(fxQuoteSchema),
    expires_at: isoDateTimeSchema,
    signatures: z.array(holdSignatureSchema).min(1),
  })
  .strict();

/** Конверт журнала репликации `intercoop_changelog`. */
export const changelogEnvelopeSchema = z
  .object({
    seq: unsignedBigIntStringSchema,
    origin_coop: eosioNameSchema,
    origin_chain_id: hex64Schema,
    origin_seq: unsignedBigIntStringSchema,
    hop_count: z.number().int().min(0),
    max_hops: z.number().int().min(1).max(32),
    app: eosioNameSchema,
    entity_type: z.string().min(1).max(128),
    entity_key: z.string().min(1).max(256),
    op: intercoopChangeOpSchema,
    dto_version: z.string().regex(FEDERATION_DTO_VERSION_RE),
    payload: z.record(z.unknown()),
    payload_hash: hex64Schema,
    proof: z.record(z.unknown()).nullable(),
    origin_sig: z.string().min(1),
    created_at: isoDateTimeSchema,
  })
  .strict();

/** Сосед в объявлении топологии `LinkStateAnnouncement`. */
export const linkStateNeighborSchema = z
  .object({
    peer: eosioNameSchema,
    peer_chain_id: hex64Schema,
    status: intercoopLinkStatusSchema,
    apps: z.array(eosioNameSchema),
  })
  .strict();

/** Подписанное объявление топологии `LinkStateAnnouncement`. */
export const linkStateAnnouncementSchema = z
  .object({
    coop: eosioNameSchema,
    chain_id: hex64Schema,
    neighbors: z.array(linkStateNeighborSchema),
    seq: unsignedBigIntStringSchema,
    timestamp: isoDateTimeSchema,
    sig: z.string().min(1),
  })
  .strict();

/** Подпись в комплекте документа. */
export const documentSignatureEntrySchema = z
  .object({
    id: z.number().int().nonnegative().optional(),
    signer: eosioNameSchema,
    public_key: z.string().min(1),
    signature: z.string().min(1),
    signed_at: z.string().min(1),
    signed_hash: hex64Schema,
    meta: z.string().optional(),
  })
  .strict();

/** Content-addressed комплект документа (`GET /intercoop/documents/:hash`). */
export const documentBundleSchema = z
  .object({
    format_version: intercoopDocumentFormatVersionSchema,
    doc_hash: hex64Schema,
    meta: z.record(z.unknown()),
    html_base64: z.string().min(1).optional(),
    sig_file_base64: z.string().min(1).optional(),
    pdf_base64: z.string().min(1).optional(),
    signatures: z.array(documentSignatureEntrySchema),
  })
  .strict();

/** Стандартное тело ошибки протокола `intercoop` v1. */
export const intercoopErrorPayloadSchema = z
  .object({
    code: intercoopErrorCodeSchema,
    message: z.string().min(1),
    params: z.record(z.unknown()).optional(),
    retryable: z.boolean(),
  })
  .strict();

/** Схема `/.well-known/coopenomics-intercoop.json` (заморожена с v1). */
export const wellKnownIntercoopDescriptorSchema = z
  .object({
    protocol_min: z.number().int().min(1),
    protocol_max: z.number().int().min(1),
    chain_id: hex64Schema,
    account: eosioNameSchema,
    public_rpc_url: z.string().url(),
    api_base_url: z.string().url(),
    manifest_mode: intercoopManifestModeSchema,
    manifest_hash: hex64Schema,
    apps: z.array(
      z
        .object({
          app: eosioNameSchema,
          dto_versions: z.array(z.string().regex(FEDERATION_DTO_VERSION_RE)).min(1),
        })
        .strict(),
    ),
    organization: z
      .object({
        short_name: z.string().min(1).max(256).optional(),
        full_name: z.string().min(1).max(512).optional(),
        country: z.string().min(2).max(64).optional(),
        inn: z.string().min(1).max(32).optional(),
        ogrn: z.string().min(1).max(32).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/** Схема `compatibility-manifest.json` v1.0 (FR10–FR12). */
export const compatibilityContractRuleSchema = z
  .object({
    allowed_code_hashes: z.array(hex64Schema).min(1),
    min_version: z.string().min(1).max(32).optional(),
    deprecated_code_hashes: z.array(hex64Schema).optional(),
  })
  .strict();

export const compatibilityJurisdictionRuleSchema = z
  .object({
    jurisdiction: z.string().min(2).max(16),
    allowed_units: z.array(unitCodeSchema).min(1),
    core_contracts: z.record(eosioNameSchema, compatibilityContractRuleSchema),
  })
  .strict();

export const compatibilityAppRuleSchema = z
  .object({
    app: eosioNameSchema,
    allowed_dto_versions: z.array(z.string().regex(FEDERATION_DTO_VERSION_RE)).min(1),
    contracts: z.record(eosioNameSchema, compatibilityContractRuleSchema),
    jurisdictions: z.array(z.string().min(2).max(16)).optional(),
  })
  .strict();

export const compatibilityLogicalRuleSchema = z
  .object({
    id: z.string().min(1).max(64),
    description: z.string().min(1).max(512),
    requires_contracts: z.array(eosioNameSchema).optional(),
    min_protocol_version: z.number().int().min(1).optional(),
  })
  .strict();

export const compatibilityManifestSchema = z
  .object({
    schema_version: z.literal(COMPATIBILITY_MANIFEST_SCHEMA_VERSION),
    version: z.number().int().positive(),
    published_at: isoDateTimeSchema,
    expires_at: isoDateTimeSchema.optional(),
    protocol_min: z.number().int().min(1),
    protocol_max: z.number().int().min(1),
    jurisdictions: z.record(z.string().min(2).max(16), compatibilityJurisdictionRuleSchema),
    apps: z.record(eosioNameSchema, compatibilityAppRuleSchema),
    rules: z.array(compatibilityLogicalRuleSchema).optional(),
  })
  .strict();

export const signedCompatibilityManifestSchema = z
  .object({
    manifest: compatibilityManifestSchema,
    manifest_hash: hex64Schema,
    signature: z.string().min(1).optional(),
    signer_public_key: z.string().min(1).optional(),
  })
  .strict();

/** Схема секции `package.json -> coopenomics.federation` (FR37). */
export const appFederationManifestSchema = z
  .object({
    app: z.string().regex(FEDERATION_APP_NAME_RE),
    dtoVersions: z.array(z.string().regex(FEDERATION_DTO_VERSION_RE)).min(1),
    ports: z.array(z.string().refine((p) => FEDERATION_REMOTE_PORT_NAMES.has(p), 'Неизвестный федеративный порт')),
    hooks: z.array(z.string().refine((h) => FEDERATION_HOOK_NAMES.has(h), 'Неизвестный хук intercoop-hooks')),
  })
  .strict();

// ── HTTP-запросы и ответы эндпоинтов протокола v1 ──────────────────────────

export const changesResponseSchema = z
  .object({
    items: z.array(changelogEnvelopeSchema),
    next_seq: unsignedBigIntStringSchema,
    has_more: z.boolean(),
  })
  .strict();

export const snapshotResponseSchema = z
  .object({
    seq: unsignedBigIntStringSchema,
    generated_at: isoDateTimeSchema,
    items: z.array(changelogEnvelopeSchema),
    link_state: linkStateAnnouncementSchema.optional(),
  })
  .strict();

export const linkProposeRequestSchema = z
  .object({
    initiator: intercoopNodeRefSchema,
    endpoint_url: z.string().url(),
    public_rpc_url: z.string().url(),
    manifest_mode: intercoopManifestModeSchema,
    manifest_hash: hex64Schema,
    protocol_min: z.number().int().min(1),
    protocol_max: z.number().int().min(1),
    open_balance_limit: moneyAmountSchema,
    statement_doc_hash: hex64Schema,
  })
  .strict();

export const linkAcceptRequestSchema = z
  .object({
    edge_key: hex64Schema,
    accepter: intercoopNodeRefSchema,
    decision_doc_hash: hex64Schema,
    agreement_doc_hash: hex64Schema,
  })
  .strict();

export const linkAppEnableRequestSchema = z
  .object({
    edge_key: hex64Schema,
    app: eosioNameSchema,
    dto_version: z.string().regex(FEDERATION_DTO_VERSION_RE),
    offer_doc_hash: hex64Schema,
  })
  .strict();

export const linkGovernanceActionRequestSchema = z
  .object({
    edge_key: hex64Schema,
    decision_doc_hash: hex64Schema,
    reason: z.string().max(512).optional(),
  })
  .strict();

export const linkStatusResponseSchema = z
  .object({
    edge_key: hex64Schema,
    status: intercoopLinkStatusSchema,
    enabled_apps: z.array(eosioNameSchema),
  })
  .strict();

export const routeReserveRequestSchema = z
  .object({
    hold_id: z.string().min(1).max(128),
    app: eosioNameSchema,
    initiator: intercoopNodeRefSchema,
    target: intercoopNodeRefSchema,
    route_nodes: z.array(intercoopNodeRefSchema).min(2),
    route_length: z.number().int().min(1),
    hop_index: z.number().int().min(0),
    resource_key: z.string().min(1).max(256),
    qty: decimalStringSchema,
    amount: moneyAmountSchema,
    fx_quotes: z.array(fxQuoteSchema).optional(),
    metadata: z.record(z.unknown()).optional(),
  })
  .strict();

export const routeCommitRequestSchema = z
  .object({
    hold_id: z.string().min(1).max(128),
    app: eosioNameSchema,
    route_nodes: z.array(intercoopNodeRefSchema).min(2),
    route_length: z.number().int().min(1),
    hop_index: z.number().int().min(0),
    proof: z.record(z.unknown()),
    document_hash: hex64Schema.optional(),
  })
  .strict();

export const routeCommitResponseSchema = z
  .object({
    hold_id: z.string().min(1).max(128),
    committed: z.boolean(),
    proof: z.record(z.unknown()).optional(),
  })
  .strict();

export const routeReleaseRequestSchema = z
  .object({
    hold_id: z.string().min(1).max(128),
    app: eosioNameSchema,
    reason: z.string().max(512).optional(),
  })
  .strict();

export const routeCompensateRequestSchema = z
  .object({
    hold_id: z.string().min(1).max(128),
    app: eosioNameSchema,
    reason_code: intercoopErrorCodeSchema,
    message: z.string().min(1).max(512),
  })
  .strict();

export const routeCommandRequestSchema = z
  .object({
    command_id: z.string().min(1).max(128),
    app: eosioNameSchema,
    command_type: z.string().min(1).max(128),
    sender: intercoopNodeRefSchema,
    target: intercoopNodeRefSchema,
    route_nodes: z.array(intercoopNodeRefSchema).min(2),
    route_length: z.number().int().min(1),
    hop_index: z.number().int().min(0),
    payload: z.record(z.unknown()),
  })
  .strict();

export const routeCommandResponseSchema = z
  .object({
    command_id: z.string().min(1).max(128),
    accepted: z.boolean(),
    response: z.record(z.unknown()).optional(),
  })
  .strict();

export const clearingConfirmRequestSchema = z
  .object({
    edge_key: hex64Schema,
    seq: unsignedBigIntStringSchema,
    ledger_chain_hash: hex64Schema,
    op_ref: hex64Schema,
    doc_hash: hex64Schema,
    amount: moneyAmountSchema,
    direction: intercoopObligationDirectionSchema,
    app: eosioNameSchema,
  })
  .strict();

export const clearingConfirmResponseSchema = z
  .object({
    edge_key: hex64Schema,
    seq: unsignedBigIntStringSchema,
    ledger_chain_hash: hex64Schema,
    matched: z.boolean(),
  })
  .strict();

export const clearingReconcileRequestSchema = z
  .object({
    edge_key: hex64Schema,
    period_id: z.string().min(1).max(64),
    expected_ledger_hash: hex64Schema,
    reconcile_act_hash: hex64Schema,
    net_amount: moneyAmountSchema,
    settlement_reference: z.string().max(256).optional(),
  })
  .strict();

export const clearingReconcileResponseSchema = z
  .object({
    edge_key: hex64Schema,
    period_id: z.string().min(1).max(64),
    reconcile_act_hash: hex64Schema,
    accepted: z.boolean(),
  })
  .strict();
