/**
 * Данные встроенного расширения «Благорост» (`capital`), выносимого в
 * приложение каталога `@voskhod/capital` (487-45).
 *
 * Расширение снимается из ядра и становится приложением каталога, а его 34
 * таблицы остаются в базе кооператива: строки пайщиков терять нельзя.
 * Приложение-наследник при первом запуске забирает их портом ядра
 * `legacyData.capital` и пишет в свою базу. Таблицы ядра после переноса не
 * трогаются: это резерв до отдельного решения об их удалении.
 *
 * Наследника называет ядро, а не приложение: право читать порт даёт согласие
 * председателя, а этот перечень ограничивает круг пакетов. Пакет вне перечня
 * получает отказ даже с согласием.
 */
export interface LegacyExtensionData {
  /** Пакеты каталога, которым ядро отдаёт данные. */
  heirs: readonly string[];
  /**
   * Таблицы расширения в базе кооператива в топологическом порядке внешних
   * ключей (родители до потомков). Выдача идёт страницами по первичному ключу:
   * по умолчанию `id`, иначе столбец из {@link keys}.
   */
  tables: readonly string[];
  /** Первичный ключ таблицы, если он не `id`. */
  keys?: Readonly<Record<string, string | readonly string[]>>;
  /**
   * Столбцы таблиц с секретами под шифром ядра. Ядро отдаёт их наследнику
   * перешифрованными его ключом (`APP_SECRETS_KEY`); открытый текст не
   * покидает ядро.
   */
  sealed?: Readonly<Record<string, readonly string[]>>;
  /**
   * Поля JSON-конфига строки `extensions.config`, зашифрованные шифром ядра
   * (например, `github_api_token_encrypted`). Перешифровываются ключом
   * наследника при отдаче `describe()`.
   */
  sealedConfig?: readonly string[];
}

/**
 * 28 таблиц Благороста с первичным ключом `_id` (uuid).
 * Остальные 6 таблиц (`capital_process_templates`, `capital_process_instances`,
 * `capital_github_file_indexes`, `capital_github_branch_commit_sync_state`,
 * `capital_issue_linked_git_commits`, `capital_issue_linked_git_commit_shas`)
 * имеют первичный ключ `id`.
 */
const CAPITAL_UNDERSCORE_ID_TABLES = [
  'capital_state',
  'capital_projects',
  'capital_contributors',
  'capital_cycles',
  'capital_appendixes',
  'capital_component_metrics',
  'capital_content_revisions',
  'capital_debts',
  'capital_expenses',
  'capital_favorites',
  'capital_invests',
  'capital_issue_metric_bindings',
  'capital_measures',
  'capital_metric_contributions',
  'capital_program_properties',
  'capital_program_wallets',
  'capital_program_withdraws',
  'capital_project_properties',
  'capital_results',
  'capital_share_transfers',
  'capital_time_entries',
  'capital_timer_sessions',
  'capital_votes',
  'capital_issues',
  'capital_segments',
  'capital_commits',
  'capital_comments',
  'capital_stories',
] as const;

const CAPITAL_KEYS: Record<string, string> = Object.fromEntries(CAPITAL_UNDERSCORE_ID_TABLES.map((t) => [t, '_id']));

/** Перечень по имени расширения; оно же стоит в имени порта `legacyData.<имя>`. */
export const LEGACY_EXTENSION_DATA: Readonly<Record<string, LegacyExtensionData>> = {
  /**
   * «Благорост» (487-45): 34 таблицы в топологическом порядке внешних ключей
   * (Tier 1 корни и независимые -> Tier 2 issues/segments/commits/linked_shas
   * -> Tier 3 comments/stories) и настройки строки `capital` с перешифровкой
   * `github_api_token_encrypted`.
   */
  capital: {
    heirs: ['@voskhod/capital'],
    tables: [
      // Tier 1: корни внешних ключей и независимые таблицы
      'capital_state',
      'capital_projects',
      'capital_contributors',
      'capital_cycles',
      'capital_issue_linked_git_commits',
      'capital_appendixes',
      'capital_component_metrics',
      'capital_content_revisions',
      'capital_debts',
      'capital_expenses',
      'capital_favorites',
      'capital_github_branch_commit_sync_state',
      'capital_github_file_indexes',
      'capital_invests',
      'capital_issue_metric_bindings',
      'capital_measures',
      'capital_metric_contributions',
      'capital_process_templates',
      'capital_process_instances',
      'capital_program_properties',
      'capital_program_wallets',
      'capital_program_withdraws',
      'capital_project_properties',
      'capital_results',
      'capital_share_transfers',
      'capital_time_entries',
      'capital_timer_sessions',
      'capital_votes',
      // Tier 2: ссылаются на Tier 1
      'capital_issues',
      'capital_segments',
      'capital_commits',
      'capital_issue_linked_git_commit_shas',
      // Tier 3: ссылаются на Tier 2
      'capital_comments',
      'capital_stories',
    ],
    keys: CAPITAL_KEYS,
    sealedConfig: ['github_api_token_encrypted'],
  },
};

/** Префикс имени порта данных снятого расширения. */
export const LEGACY_DATA_PORT_PREFIX = 'legacyData.';

/** Методы порта данных снятого расширения. */
export const LEGACY_DATA_METHODS = ['describe', 'page'] as const;
