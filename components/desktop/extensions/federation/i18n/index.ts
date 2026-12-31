/**
 * Словарь расширения «Федерация» (`federation`).
 * Регистрируется при первом импорте (подключает install.ts).
 */
import { registerMessages } from 'src/shared/i18n';
import ru from './ru.json';

registerMessages('extension:federation', ru);

export { t, te } from 'src/shared/i18n';
