/**
 * Словарь встроенного приложения «Федерация» (`federation`).
 * Регистрируется при первом импорте модуля расширения.
 */
import { registerMessages } from '@coopenomics/i18n/server';
import ru from './ru.json';

registerMessages('ru', ru, 'extension:federation');

export { t, te, currentLocale } from '@coopenomics/i18n/server';
