/**
 * Схема единого подписанного манифеста совместимости контрактов
 * `compatibility-manifest.json` (v1.0, FR10–FR12).
 *
 * В режиме `ANO_SIGNED` манифест подписывается ключом АНО по дайджесту
 * `sha256(JCS(manifest))` и проверяется узлами локально за < 5 мс (NFR3).
 * В режиме `PINNED_CUSTOM` оба кооператива закрепляют одинаковый
 * `manifest_hash = sha256(JCS(manifest))` в решениях Советов и `intercoop::links`.
 */

export const COMPATIBILITY_MANIFEST_SCHEMA_VERSION = '1.0' as const;

/** Разрешённые хэши байткода (`get_code_hash`) и версии для системного контракта. */
export interface CompatibilityContractRule {
  /** Разрешённые SHA-256 хэши WASM-кода контракта (64 hex-символа). */
  allowed_code_hashes: string[];
  /** Минимально совместимая версия стандарта контракта (semver). */
  min_version?: string;
  /** Пометка устаревших хэшей, допустимых в переходном окне N-1. */
  deprecated_code_hashes?: string[];
}

/** Набор правил Уровня 1 (системные контракты ядра) для конкретной юрисдикции. */
export interface CompatibilityJurisdictionRule {
  /** Код юрисдикции (ISO-3166-1 alpha-2 или `GLOBAL`, например `"RU"`). */
  jurisdiction: string;
  /** Разрешённые государственные учётные валюты ребра (например `["RUB"]`). */
  allowed_units: string[];
  /** Матрица разрешённых хэшей системных контрактов (`registrator`, `soviet`, `ledger2`, `intercoop`, `wallet`). */
  core_contracts: Record<string, CompatibilityContractRule>;
}

/** Набор правил Уровня 2 (прикладное приложение федерации). */
export interface CompatibilityAppRule {
  /** Идентификатор приложения федерации (`eosio::name`, например `"marketplace"`). */
  app: string;
  /** Поддерживаемые мажорные/минорные версии DTO приложения (например `["1.0"]`). */
  allowed_dto_versions: string[];
  /** Разрешённые хэши прикладных смарт-контрактов приложения. */
  contracts: Record<string, CompatibilityContractRule>;
  /** Ограничение по юрисдикциям; пусто/отсутствует — доступно во всех юрисдикциях манифеста. */
  jurisdictions?: string[];
}

/** Дополнительное логическое ограничение совместимости (FR10). */
export interface CompatibilityLogicalRule {
  id: string;
  description: string;
  /** Обязательные ключи контрактов или возможностей, которые должны присутствовать одновременно. */
  requires_contracts?: string[];
  /** Минимальная версия протокола `intercoop` для применения правила. */
  min_protocol_version?: number;
}

/** Тело файла `compatibility-manifest.json` версии `1.0`. */
export interface CompatibilityManifest {
  schema_version: typeof COMPATIBILITY_MANIFEST_SCHEMA_VERSION;
  /** Монотонный номер релиза манифеста (защита от downgrade). */
  version: number;
  /** Дата публикации манифеста (ISO-8601 UTC). */
  published_at: string;
  /** Рекомендуемый срок актуальности (ISO-8601 UTC). */
  expires_at?: string;
  protocol_min: number;
  protocol_max: number;
  jurisdictions: Record<string, CompatibilityJurisdictionRule>;
  apps: Record<string, CompatibilityAppRule>;
  rules?: CompatibilityLogicalRule[];
}

/** Конверт раздачи манифеста через `GET /intercoop/manifest` (заморожен с v1). */
export interface SignedCompatibilityManifest {
  manifest: CompatibilityManifest;
  /** `sha256(JCS(manifest))` — 64 hex-символа в нижнем регистре. */
  manifest_hash: string;
  /** Подпись АНО (`SIG_K1_…`) по `manifest_hash` для режима `ANO_SIGNED`; для `PINNED_CUSTOM` может быть пустой. */
  signature?: string;
  /** Публичный ключ подписанта АНО (`PUB_K1_…`). */
  signer_public_key?: string;
}
