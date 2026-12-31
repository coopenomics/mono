import './i18n';
import { markRaw } from 'vue';
import { agreementsBase } from 'src/shared/lib/consts/workspaces';
import type { IWorkspaceConfig } from 'src/shared/lib/types/workspace';
import { FederationClearingPage, FederationGraphPage, FederationLinksPage } from './pages';
import { t } from './i18n';

function buildCommands(): IWorkspaceConfig['commands'] {
  return [
    {
      id: 'federation.graph',
      title: t('federation.install.graphCmdTitle'),
      icon: 'hub',
      // i18n-ignore: ключевые слова поиска команды
      keywords: ['федерация', 'граф', 'карта', 'кооперативы', 'связи', 'federation', 'intercoop'],
      requires: 'Federation:read:summary',
      route: { name: 'federation-graph' },
    },
    {
      id: 'federation.links',
      title: t('federation.install.linksCmdTitle'),
      icon: 'link',
      // i18n-ignore: ключевые слова поиска команды
      keywords: ['федерация', 'связи', 'подключить', 'партнёр', 'аттестация', 'пауза', 'выход'],
      requires: 'Federation:read',
      route: { name: 'federation-links' },
    },
    {
      id: 'federation.clearing',
      title: t('federation.install.clearingCmdTitle'),
      icon: 'balance',
      // i18n-ignore: ключевые слова поиска команды
      keywords: ['клиринг', 'сверка', 'акт', 'обязательства', 'сальдо', 'погашение', 'federation'],
      requires: 'Federation:clearing:read',
      route: { name: 'federation-clearing' },
    },
  ];
}

function buildRoutes(): IWorkspaceConfig['routes'] {
  return [
    {
      meta: {
        title: t('federation.install.workspaceTitle'),
        icon: 'hub',
      },
      path: '/:coopname/federation',
      name: 'federation',
      children: [
        {
          path: 'graph',
          name: 'federation-graph',
          component: markRaw(FederationGraphPage),
          meta: {
            title: t('federation.install.graphTitle'),
            icon: 'hub',
            requires: 'Federation:read:summary',
            agreements: agreementsBase,
            requiresAuth: true,
          },
        },
        {
          path: 'links',
          name: 'federation-links',
          component: markRaw(FederationLinksPage),
          meta: {
            title: t('federation.install.linksTitle'),
            icon: 'link',
            requires: 'Federation:read',
            agreements: agreementsBase,
            requiresAuth: true,
          },
        },
        {
          path: 'clearing',
          name: 'federation-clearing',
          component: markRaw(FederationClearingPage),
          meta: {
            title: t('federation.install.clearingTitle'),
            icon: 'balance',
            requires: 'Federation:clearing:read',
            agreements: agreementsBase,
            requiresAuth: true,
          },
        },
      ],
    },
  ];
}

export default async function (): Promise<IWorkspaceConfig[]> {
  return [
    {
      workspace: 'federation',
      extension_name: 'federation',
      title: t('federation.install.workspaceTitle'),
      icon: 'hub',
      defaultRoute: 'federation-graph',
      commands: buildCommands(),
      routes: buildRoutes(),
    },
  ];
}
