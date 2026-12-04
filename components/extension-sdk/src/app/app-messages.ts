import { registerMessages, t, te } from '@coopenomics/i18n/server';

/** Дерево словаря приложения: `{ errors: { КОД: 'текст {param}' }, … }`. */
export type AppMessages = Parameters<typeof registerMessages>[1];

/**
 * Словарь приложения каталога: тексты отказов (`errors.<КОД>`) и надписей.
 * Регистрируется через SDK, поэтому `AppError` и приложение читают один и
 * тот же экземпляр словаря. Звать при импорте модуля переводов приложения —
 * до первого отказа.
 */
export function registerAppMessages(name: string, messages: AppMessages, locale = 'ru'): void {
  registerMessages(locale, messages, `extension:${name}`);
}

export { t, te };
