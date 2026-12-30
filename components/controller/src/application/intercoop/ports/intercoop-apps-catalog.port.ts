import type { WellKnownAppDescriptor } from '@coopenomics/intercoop';

/**
 * Внутренний порт чтения перечня активных федеративных приложений узла
 * (`coopenomics.federation`) для `WellKnownController` и Уровня 2 аттестации.
 *
 * Позволяет движку ядра (`application/intercoop/`) не импортировать расширение
 * `extensions/apps-catalog-proxy/` напрямую — биндинг выполняется в
 * `InnercoopBridgeModule` без циклов и `forwardRef`.
 */
export const INTERCOOP_APPS_CATALOG_PORT = Symbol.for('Intercoop.AppsCatalog');

export interface IIntercoopAppsCatalogPort {
  listFederationApps(): WellKnownAppDescriptor[];
  getFederationApp(app: string): WellKnownAppDescriptor | null;
}
