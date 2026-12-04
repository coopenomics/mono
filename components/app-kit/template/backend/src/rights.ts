import type { AppRightsConfig } from '@coopenomics/extension-sdk';

/**
 * Права приложения: роль пайщика → ресурс → действия. Операция называет
 * право `@RequireRight('SignProbe', 'run')` и стоит под `RightsGuard`;
 * нехватка прав — отказ с кодом `deniedCode` из словаря приложения.
 */
export const exampleappRights: AppRightsConfig = {
  table: {
    chairman: { SignProbe: ['run'] },
  },
  deniedCode: 'EXAMPLEAPP_INSUFFICIENT_RIGHTS',
};
