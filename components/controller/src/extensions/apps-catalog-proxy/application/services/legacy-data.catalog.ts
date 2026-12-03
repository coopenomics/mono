/**
 * Данные встроенных расширений, снятых из ядра (02.12.2026, 487-42).
 *
 * Расширение снимается из ядра и становится приложением каталога, а его таблицы остаются в
 * базе кооператива: строки пайщиков терять нельзя. Приложение-наследник при
 * первом запуске забирает их портом ядра `legacyData.<расширение>` и пишет в
 * свою базу. Таблицы ядра после переноса не трогаются: это резерв до
 * отдельного решения об их удалении.
 *
 * Наследника называет ядро, а не приложение: право читать порт даёт согласие
 * председателя, а этот перечень ограничивает круг пакетов. Пакет вне перечня
 * получает отказ даже с согласием — данные пайщиков не переходят к
 * приложению, которое просто заявило порт в манифесте.
 */
export interface LegacyExtensionData {
  /** Пакеты каталога, которым ядро отдаёт данные. */
  heirs: readonly string[];
  /**
   * Таблицы расширения в базе кооператива. Выдача идёт страницами по
   * первичному ключу: по умолчанию `id`, иначе столбец из {@link keys}.
   */
  tables: readonly string[];
  /**
   * Первичный ключ таблицы, если он не `id` (487-41: у таблиц «Карты
   * кооператора» ключи `coopname`, `exit_hash`, `username`, `grant_jti`).
   * Ключ из одного столбца: по нему ядро листает таблицу.
   */
  keys?: Readonly<Record<string, string>>;
  /**
   * Столбцы с секретами под шифром ядра (487-49). Ядро отдаёт их наследнику
   * перешифрованными его ключом (`APP_SECRETS_KEY`); открытый текст не
   * покидает ядро. Шифр ядра приложению не передаётся, и без перешифровки
   * перенесённый секрет остался бы нечитаемым.
   */
  sealed?: Readonly<Record<string, readonly string[]>>;
}

/** Перечень по имени расширения; оно же стоит в имени порта `legacyData.<имя>`. */
export const LEGACY_EXTENSION_DATA: Readonly<Record<string, LegacyExtensionData>> = {
  /** «Стол связи»: привязки Matrix, комнаты, звонки и расшифровки, календарь. */
  chatcoop: {
    heirs: ['@voskhod/chatcoop'],
    tables: [
      'matrix_users',
      'union_chats',
      'chatcoop_state',
      'chatcoop_managed_matrix_rooms',
      'chatcoop_room_message_history',
      'chatcoop_call_transcriptions',
      'chatcoop_transcription_segments',
      'chatcoop_calendar_events',
      'chatcoop_calendar_ics_subscriptions',
    ],
  },
  /**
   * «Робот совета»: журнал решений и ключи подписи членов совета (решение
   * владельца 02.12.2026 — ключи переносятся перешифрованными, члены совета
   * не вносят их заново).
   */
  robot: {
    heirs: ['@voskhod/autoboard'],
    tables: ['soviet_robot_decisions', 'soviet_robot_keys'],
    sealed: { soviet_robot_keys: ['encrypted_wif'] },
  },
  /**
   * «Кооперативный участок» (03.12.2026, 487-43): собрания участков с
   * вопросами, заявки доверенных лиц, обязательства председателей. Доверенности
   * не переносятся: их реестр ведёт ядро (`powers_of_attorney`). Зеркала
   * цепи держат первичный ключ в `_id` (uuid): `id` у них — номер записи в
   * цепи. Имя — `trustee`, как у расширения в реестре: по нему ядро находит
   * его настройки.
   */
  trustee: {
    heirs: ['@voskhod/ku'],
    tables: ['ku_decisions', 'ku_decision_questions', 'ku_trust_requests', 'ku_trustee_liabilities'],
    keys: { ku_decisions: '_id', ku_decision_questions: '_id', ku_trust_requests: '_id' },
  },
  /**
   * «Карта кооператора» (487-41): подтверждения членства, состояние
   * подключения к сети карт, сессии входа с картой, объявления оператора,
   * ожидающие выходы и привязки, использованные гранты анкеты. Секретов под
   * шифром ядра в таблицах нет.
   */
  cardcoop: {
    heirs: ['@voskhod/cardcoop'],
    tables: [
      'cardcoop_attestations',
      'cardcoop_connect_state',
      'cardcoop_entry_sessions',
      'cardcoop_operator_announcements',
      'cardcoop_pending_exits',
      'cardcoop_pending_links',
      'cardcoop_used_grants',
    ],
    keys: {
      cardcoop_operator_announcements: 'coopname',
      cardcoop_pending_exits: 'exit_hash',
      cardcoop_pending_links: 'username',
      cardcoop_used_grants: 'grant_jti',
    },
  },
};

/** Префикс имени порта данных снятого расширения. */
export const LEGACY_DATA_PORT_PREFIX = 'legacyData.';

/** Методы порта данных снятого расширения. */
export const LEGACY_DATA_METHODS = ['describe', 'page'] as const;
