/** Права прежней версии приложения на время её замены новой. */
export interface AppPortGrantPrevious {
  ports: string[];
  chainActions: string[];
  registries: unknown;
}

/**
 * Заявка приложения каталога на порты ядра: что пакету разрешено и по какому
 * токену ядро его узнаёт. Сам токен не хранится — только его sha256.
 */
export class AppPortGrantRecord {
  /** Пакет каталога `@scope/name`. */
  packageId!: string;
  /** sha256 токена приложения, hex. */
  tokenHash!: string;
  /** Порты ядра, открытые приложению: имена из каталога удалённых портов. */
  ports!: string[];
  /** Действия цепи, которые ядро подпишет по просьбе приложения: `контракт::действие`. */
  chainActions!: string[];
  /** Объявления наследника в реестрах ядра (`coopenomics.coreRegistries`); `null` — не объявлял. */
  registries?: unknown;
  /**
   * sha256 ключа прежней версии на время обновления (487-54): работающая
   * версия ходит в ядро прежним ключом, пока оркестратор не подтвердит новую
   * либо не вернёт прежнюю. `null` — обновления в ходу нет.
   */
  previousTokenHash?: string | null;
  /** Порты, действия цепи и реестры прежней версии на время обновления. */
  previous?: AppPortGrantPrevious | null;
  createdAt!: Date;
  updatedAt!: Date;
}
