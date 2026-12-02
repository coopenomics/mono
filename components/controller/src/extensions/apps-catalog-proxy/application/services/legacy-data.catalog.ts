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
   * Таблицы расширения в базе кооператива. У каждой первичный ключ `id`:
   * выдача идёт страницами по нему.
   */
  tables: readonly string[];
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
};

/** Префикс имени порта данных снятого расширения. */
export const LEGACY_DATA_PORT_PREFIX = 'legacyData.';

/** Методы порта данных снятого расширения. */
export const LEGACY_DATA_METHODS = ['describe', 'page'] as const;
