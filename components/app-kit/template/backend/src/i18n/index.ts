import { registerAppMessages } from '@coopenomics/extension-sdk';
import ru from './ru.json';

/**
 * Словарь приложения: тексты отказов `errors.<КОД>`. Модуль приложения
 * импортирует этот файл, поэтому словарь готов раньше первого отказа.
 */
registerAppMessages('exampleapp', ru);
