/**
 * Настройки приложения каталога (01.12.2026, 487-48).
 *
 * Настройки (ключи внешних сервисов, адреса, флаги) председатель вводит на
 * странице приложения в каталоге — тем же путём, что у встроенных расширений:
 * сразу после установки, пока обязательные поля не заполнены, установка не
 * завершена. Отдельной страницы настроек на столе приложения нет.
 *
 * Приложение даёт ядру служебный порт `app-settings` (имя — в манифесте,
 * `coopenomics.provides`). Ядро вызывает его адресно — у названного пакета —
 * через посредника оркестратора. Значения хранит само приложение (секреты —
 * шифротекстом `AppSecrets`); ядру приложение отдаёт только признаки «задано».
 *
 * Форма описывается той же JSON-схемой, что настройки встроенных расширений:
 * стол рисует её общим компонентом формы.
 */

/**
 * Настройки приложения: форма по JSON-схеме и сохранение значений (01.12.2026,
 * 487-48). Председатель заполняет форму на странице приложения в каталоге
 * сразу после установки. Значения хранит приложение, секреты — шифротекстом;
 * ядру приложение отдаёт только признак «задано». Ядро зовёт порт адресно, у
 * названного пакета.
 */
export const APP_SETTINGS_APP_PORT_NAME = 'app-settings';

/** Методы порта, открытые посреднику. */
export const APP_SETTINGS_APP_PORT_METHODS = ['form', 'save'] as const;

/**
 * Значение секретного поля в ответе `form`: секрет задан, но не показывается.
 * Стол показывает «задано»; то же значение, присланное в `save`, означает
 * «оставить прежний секрет».
 */
export const APP_SETTINGS_SECRET_SET = '__secret_set__';

/** Подпись и поведение поля формы — те же ключи, что у настроек встроенных расширений. */
export interface AppSettingsFieldDescription {
  /** Подпись поля. */
  label: string;
  /** Пояснение под полем. */
  note?: string;
  /** Скрытый ввод: ключи и пароли. */
  password?: boolean;
  placeholder?: string;
}

export interface AppSettingsField {
  type: 'string' | 'number' | 'boolean';
  description: AppSettingsFieldDescription;
}

/** JSON-схема формы: объект с перечнем полей и обязательными полями. */
export interface AppSettingsSchema {
  type: 'object';
  properties: Record<string, AppSettingsField>;
  required: string[];
}

export interface AppSettingsForm {
  schema: AppSettingsSchema;
  /** Текущие значения; секретное заданное поле — `APP_SETTINGS_SECRET_SET`. */
  values: Record<string, unknown>;
  /** Обязательное заполнено — приложение работает, установка завершена. */
  configured: boolean;
}

/** Порт настроек, который приложение даёт ядру. */
export interface IAppSettingsAppPort {
  form(): Promise<AppSettingsForm>;
  /**
   * Сохранить настройки. Пустое значение стирает поле, `APP_SETTINGS_SECRET_SET`
   * оставляет прежний секрет. `username` — председатель, сохранивший настройки.
   */
  save(values: Record<string, unknown>, username: string): Promise<AppSettingsForm>;
}
