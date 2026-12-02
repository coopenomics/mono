/**
 * Секреты приложения каталога: шифр секретных настроек и учётные данные,
 * выведенные из секрета узла. Подпуть без зависимостей кроме `node:crypto`:
 * его импортируют оркестратор и ядро, не загружая остальной набор.
 */
export { AppSecrets, AppSecretsError } from './app-secrets';
export { appInboundToken, appOutboundToken, appSecretsKey } from './app-credentials';
