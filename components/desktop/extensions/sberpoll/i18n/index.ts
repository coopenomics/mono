/**
 * Словарь расширения «Робот Сбер-платежей» (`sberpoll`).
 * Регистрируется при первом импорте (подключает install.ts).
 */
import { registerMessages } from 'src/shared/i18n';
import ru from './ru.json';

registerMessages('extension:sberpoll', ru);

export { t, te } from 'src/shared/i18n';
