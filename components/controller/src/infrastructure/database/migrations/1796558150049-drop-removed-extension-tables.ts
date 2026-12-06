import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Таблицы расширений, снятых из ядра, удаляются (06.12.2026, blago 487-60,
 * задача 12 заключения аудита приложений каталога, шаг 5).
 *
 * Пять расширений ядра стали приложениями каталога; их данные приложения
 * перенесли в свои базы (сверка 06.12.2026: число строк совпало на всех
 * активных узлах), порты переноса `legacyData.*` из ядра сняты. Код ядра
 * этих таблиц не читает. Решение владельца: таблицы сохранить в резерв и
 * удалить, срок хранения не ждать.
 *
 * Копия снята до выпуска с этой миграцией — плейбук
 * `reserve/legacy-extension-tables.yaml` (playbooks), префикс
 * `legacy_extension_tables/<узел>/` в бакете резерва контура: testnet —
 * voskhod; production — voskhod, pgrzosdeyuwg, fgrtejiwnynn.
 *
 * Удаление без CASCADE: внешний ключ из таблицы вне перечня остановит
 * миграцию, а не снимет ограничение молча. Отката нет — данные в копии.
 */
export const REMOVED_EXTENSION_TABLES: readonly string[] = [
  // «Стол связи» → @voskhod/chatcoop
  'matrix_users',
  'union_chats',
  'chatcoop_state',
  'chatcoop_managed_matrix_rooms',
  'chatcoop_room_message_history',
  'chatcoop_call_transcriptions',
  'chatcoop_transcription_segments',
  'chatcoop_calendar_events',
  'chatcoop_calendar_ics_subscriptions',
  // «Робот совета» → @voskhod/autoboard
  'soviet_robot_decisions',
  'soviet_robot_keys',
  // «Кооперативный участок» → @voskhod/ku
  'ku_decisions',
  'ku_decision_questions',
  'ku_trust_requests',
  'ku_trustee_liabilities',
  // «Карта кооператора» → @voskhod/cardcoop
  'cardcoop_attestations',
  'cardcoop_connect_state',
  'cardcoop_entry_sessions',
  'cardcoop_operator_announcements',
  'cardcoop_pending_exits',
  'cardcoop_pending_links',
  'cardcoop_used_grants',
  // «Стол заказов» → @voskhod/marketplace
  'available_categories',
  'categories',
  'types',
  'marketplace_apl_reception',
  'marketplace_branch_aid',
  'marketplace_branch_period',
  'marketplace_cart',
  'marketplace_cart_item',
  'marketplace_category',
  'marketplace_consolidated_request',
  'marketplace_container',
  'marketplace_container_type',
  'marketplace_handoff_code',
  'marketplace_inventory',
  'marketplace_inventory_movement',
  'marketplace_issuance_saga',
  'marketplace_ku_details',
  'marketplace_moderation_log',
  'marketplace_offer',
  'marketplace_order',
  'marketplace_outgoing_payment_request',
  'marketplace_return_claim',
  'marketplace_secure_due',
  'marketplace_review',
  'marketplace_shipment',
  'marketplace_stock_proposal',
  'marketplace_storage_cell',
  'marketplace_supplier',
  'marketplace_supplier_claim',
  'marketplace_supplier_profile',
  'marketplace_supplier_settings',
  'marketplace_supply_validation_log',
  'marketplace_ttn_document',
  'marketplace_vitrine',
  'marketplace_writeoff_proposal',
];

const UP: readonly string[] = [
  `DROP TABLE IF EXISTS ${REMOVED_EXTENSION_TABLES.map((t) => `"${t}"`).join(', ')}`,
];

const DOWN: readonly string[] = [];

export class CoreDropRemovedExtensionTables1796558150049 implements SchemaMigration {
  name = 'CoreDropRemovedExtensionTables1796558150049';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
