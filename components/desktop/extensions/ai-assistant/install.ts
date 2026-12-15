import './i18n';
import { markRaw } from 'vue';
import { agreementsBase } from 'src/shared/lib/consts/workspaces';
import type { IWorkspaceConfig } from 'src/shared/lib/types/workspace';
import { registerGlobalOverlay } from 'src/shared/lib/overlays/global-overlays';
import { registerWorkspaceSwitcherAction } from 'src/shared/lib/overlays/workspace-switcher-actions';
import { useSessionStore } from 'src/entities/Session';
import { t } from './i18n';
import AiSwitcherButton from './ui/AiSwitcherButton.vue';
import AiChatOverlay from './ui/AiChatOverlay.vue';
import AiConnectionPage from './pages/AiConnectionPage.vue';
import AiQuotasPage from './pages/AiQuotasPage.vue';
import AiPersonalRulesPage from './pages/AiPersonalRulesPage.vue';
import AiAnalyticsPage from './pages/AiAnalyticsPage.vue';
import { useAiAssistantStore } from './model/useAiAssistantStore';

function syncInitialAccess(): void {
  // Сразу обновляем состояние доступа (важно при установке расширения без перезагрузки вкладки)
  try {
    if (typeof window !== 'undefined' && useSessionStore().isAuth) {
      void useAiAssistantStore().loadAccess();
    }
  } catch {
    // Pinia может быть ещё не активна на SSR
  }
}

function buildCommands(): IWorkspaceConfig['commands'] {
  return [
    {
      id: 'ai-assistant.connection',
      title: t('aiAssistant.install.connectionCmdTitle'),
      icon: 'hub',
      // i18n-ignore: ключевые слова поиска команды
      keywords: ['ai', 'ии', 'помощник', 'ключ', 'модель'],
      requires: 'AiAssistant:admin',
      route: { name: 'ai-assistant-connection' },
    },
    {
      id: 'ai-assistant.quotas',
      title: t('aiAssistant.install.quotasCmdTitle'),
      icon: 'groups',
      // i18n-ignore: ключевые слова поиска команды
      keywords: ['ai', 'ии', 'лимиты', 'группы', 'доступ'],
      requires: 'AiAssistant:admin',
      route: { name: 'ai-assistant-quotas' },
    },
    {
      id: 'ai-assistant.personal-rules',
      title: t('aiAssistant.install.personalRulesCmdTitle'),
      icon: 'person_outline',
      // i18n-ignore: ключевые слова поиска команды
      keywords: ['ai', 'ии', 'персональные', 'правила', 'пайщик'],
      requires: 'AiAssistant:admin',
      route: { name: 'ai-assistant-personal-rules' },
    },
    {
      id: 'ai-assistant.analytics',
      title: t('aiAssistant.install.analyticsCmdTitle'),
      icon: 'analytics',
      // i18n-ignore: ключевые слова поиска команды
      keywords: ['ai', 'ии', 'аналитика', 'расходы'],
      requires: 'AiAssistant:admin',
      route: { name: 'ai-assistant-analytics' },
    },
  ];
}

function buildRoutes(): IWorkspaceConfig['routes'] {
  const pageMeta = (titleKey: Parameters<typeof t>[0], icon: string) => ({
    title: t(titleKey),
    icon,
    requires: 'AiAssistant:admin',
    agreements: agreementsBase,
    requiresAuth: true,
  });

  return [
    {
      meta: {
        title: t('aiAssistant.install.metaTitle'),
        icon: 'auto_awesome',
        requires: 'AiAssistant:admin',
      },
      path: '/:coopname/ai-assistant',
      name: 'ai-assistant',
      children: [
        {
          path: 'connection',
          name: 'ai-assistant-connection',
          component: markRaw(AiConnectionPage),
          meta: pageMeta('aiAssistant.install.connectionTitle', 'hub'),
        },
        {
          path: 'quotas',
          name: 'ai-assistant-quotas',
          component: markRaw(AiQuotasPage),
          meta: pageMeta('aiAssistant.install.quotasTitle', 'groups'),
        },
        {
          path: 'personal-rules',
          name: 'ai-assistant-personal-rules',
          component: markRaw(AiPersonalRulesPage),
          meta: pageMeta('aiAssistant.install.personalRulesTitle', 'person_outline'),
        },
        {
          path: 'analytics',
          name: 'ai-assistant-analytics',
          component: markRaw(AiAnalyticsPage),
          meta: pageMeta('aiAssistant.install.analyticsTitle', 'analytics'),
        },
      ],
    },
  ];
}

export default async function (): Promise<IWorkspaceConfig[]> {
  registerWorkspaceSwitcherAction('ai-assistant-btn', AiSwitcherButton);
  registerGlobalOverlay('ai-assistant-chat', AiChatOverlay);
  syncInitialAccess();

  return [
    {
      workspace: 'ai-assistant',
      extension_name: 'ai-assistant',
      title: t('aiAssistant.install.workspaceTitle'),
      icon: 'auto_awesome',
      defaultRoute: 'ai-assistant-connection',
      commands: buildCommands(),
      routes: buildRoutes(),
    },
  ];
}
