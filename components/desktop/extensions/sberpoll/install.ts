import './i18n';
import { markRaw } from 'vue';
import { agreementsBase } from 'src/shared/lib/consts/workspaces';
import type { IWorkspaceConfig } from 'src/shared/lib/types/workspace';
import SberpollOAuthCallbackPage from './pages/SberpollOAuthCallbackPage.vue';
import SberpollPaymentsPage from './pages/SberpollPaymentsPage.vue';
import SberpollSettingsPage from './pages/SberpollSettingsPage.vue';
import { t } from './i18n';

function buildCommands(): IWorkspaceConfig['commands'] {
  return [
    {
      id: 'sberpoll.payments',
      title: t('sberpoll.install.paymentsCmdTitle'),
      icon: 'receipt_long',
      // i18n-ignore: ключевые слова поиска команды
      keywords: ['sber', 'сбер', 'робот', 'платежи', 'автоплатежи', 'выписка'],
      requires: 'Sberpoll:read',
      route: { name: 'sberpoll-payments' },
    },
    {
      id: 'sberpoll.settings',
      title: t('sberpoll.install.settingsCmdTitle'),
      icon: 'tune',
      // i18n-ignore: ключевые слова поиска команды
      keywords: ['sber', 'сбер', 'робот', 'настройки', 'сертификат', 'p12', 'подключение'],
      requires: 'Sberpoll:manage',
      route: { name: 'sberpoll-settings' },
    },
  ];
}

function buildRoutes(): IWorkspaceConfig['routes'] {
  return [
    {
      meta: {
        title: t('sberpoll.install.workspaceTitle'),
        icon: 'account_balance',
        requires: 'Sberpoll:read',
      },
      path: '/:coopname/sberpoll',
      name: 'sberpoll',
      children: [
        {
          path: 'payments',
          name: 'sberpoll-payments',
          component: markRaw(SberpollPaymentsPage),
          meta: {
            title: t('sberpoll.install.paymentsTitle'),
            icon: 'receipt_long',
            requires: 'Sberpoll:read',
            agreements: agreementsBase,
            requiresAuth: true,
          },
        },
        {
          path: 'settings',
          name: 'sberpoll-settings',
          component: markRaw(SberpollSettingsPage),
          meta: {
            title: t('sberpoll.install.settingsTitle'),
            icon: 'tune',
            requires: 'Sberpoll:manage',
            agreements: agreementsBase,
            requiresAuth: true,
          },
        },
        {
          path: 'oauth-callback',
          name: 'sberpoll-oauth-callback',
          component: markRaw(SberpollOAuthCallbackPage),
          meta: {
            title: t('sberpoll.install.oauthCallbackTitle'),
            icon: 'login',
            requires: 'Sberpoll:manage',
            agreements: agreementsBase,
            requiresAuth: true,
            hidden: true,
          },
        },
      ],
    },
  ];
}

export default async function (): Promise<IWorkspaceConfig[]> {
  return [
    {
      workspace: 'sberpoll',
      extension_name: 'sberpoll',
      title: t('sberpoll.install.workspaceTitle'),
      icon: 'account_balance',
      defaultRoute: 'sberpoll-payments',
      commands: buildCommands(),
      routes: buildRoutes(),
    },
  ];
}
