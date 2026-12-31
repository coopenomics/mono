/**
 * Внутренний DI-токен для передачи `FederationRights` (`AppRights`) из
 * встроенного расширения `extensions/federation` в `IntercoopModule`
 * через composition root (`InnercoopBridgeModule`) без прямого импорта
 * расширения из ядра и без `forwardRef`.
 */
export const FEDERATION_RIGHTS_PORT = Symbol.for('Intercoop.FederationRights');
