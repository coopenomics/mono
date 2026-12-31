import type { IWorkspaceConfig } from 'src/shared/lib/types/workspace';

// Импортируем все функции установки расширений
import cashierInstall from '../../../extensions/cashier/install';
import chairmanInstall from '../../../extensions/chairman/install';
// Стол «Приложения» (26.10.2026): каталог, установленные, подписки и подключение.
import appsInstall from '../../../extensions/apps/install';
import expensesInstall from '../../../extensions/expenses/install';
import participantInstall from '../../../extensions/participant/install';
import powerupInstall from '../../../extensions/powerup/install';
import sovietInstall from '../../../extensions/soviet/install';
import reportsInstall from '../../../extensions/reports/install';
// Расширение `developer` даёт два стола: «Стол разработчика» пайщика-издателя
// и «Стол администратора» каталога. Видимость страниц регулируют права от
// ядра (meta.requires в install.ts).
import developerInstall from '../../../extensions/developer/install';
import appsAdminInstall from '../../../extensions/developer/admin/install';
import aiAssistantInstall from '../../../extensions/ai-assistant/install';
import sberpollInstall from '../../../extensions/sberpoll/install';
import federationInstall from '../../../extensions/federation/install';

/**
 * Единый регистр всех доступных расширений
 * Ключ - имя расширения, значение - функция установки
 */
export const extensionsRegistry: Record<string, () => Promise<IWorkspaceConfig[]>> = {
  cashier: cashierInstall,
  chairman: chairmanInstall,
  apps: appsInstall,
  expenses: expensesInstall,
  participant: participantInstall,
  powerup: powerupInstall,
  soviet: sovietInstall,
  reports: reportsInstall,
  developer: developerInstall,
  appsadmin: appsAdminInstall,
  'ai-assistant': aiAssistantInstall,
  sberpoll: sberpollInstall,
  federation: federationInstall,
};

/**
 * Получить список всех доступных расширений
 */
export function getAvailableExtensions(): string[] {
  return Object.keys(extensionsRegistry);
}

/**
 * Проверить, существует ли расширение
 */
export function isExtensionAvailable(extensionName: string): boolean {
  return extensionName in extensionsRegistry;
}

/**
 * Получить функцию установки расширения
 */
export function getExtensionInstaller(extensionName: string): (() => Promise<IWorkspaceConfig[]>) | undefined {
  return extensionsRegistry[extensionName];
}
