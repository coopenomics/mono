import { markRaw } from 'vue';
import { agreementsBase } from 'src/shared/lib/consts/workspaces';
import type { IWorkspaceConfig } from 'src/shared/lib/types/workspace';
import { registerGlobalOverlay } from 'src/shared/lib/overlays/global-overlays';
import { registerWorkspaceSwitcherAction } from 'src/shared/lib/overlays/workspace-switcher-actions';
import AiSwitcherButton from './ui/AiSwitcherButton.vue';
import AiChatOverlay from './ui/AiChatOverlay.vue';
import AiSettingsPage from './pages/AiSettingsPage.vue';

export default async function (): Promise<IWorkspaceConfig[]> {
  registerWorkspaceSwitcherAction('ai-assistant-btn', AiSwitcherButton);
  registerGlobalOverlay('ai-assistant-chat', AiChatOverlay);

  return [
    {
      workspace: 'ai-assistant',
      extension_name: 'ai-assistant',
      title: 'Персональный помощник (@ai)',
      icon: 'auto_awesome',
      defaultRoute: 'ai-assistant-settings',
      commands: [
        {
          id: 'ai-assistant.settings',
          title: 'Настройки @ai — Персональный помощник',
          icon: 'auto_awesome',
          keywords: ['ai', 'ии', 'помощник', 'чат', 'лимиты'],
          requires: 'AiAssistant:admin',
          route: { name: 'ai-assistant-settings' },
        },
      ],
      routes: [
        {
          meta: {
            title: 'Персональный помощник (@ai)',
            icon: 'auto_awesome',
            requires: 'AiAssistant:admin',
          },
          path: '/:coopname/ai-assistant',
          name: 'ai-assistant',
          children: [
            {
              path: 'settings',
              name: 'ai-assistant-settings',
              component: markRaw(AiSettingsPage),
              meta: {
                title: 'Настройки @ai',
                icon: 'tune',
                requires: 'AiAssistant:admin',
                agreements: agreementsBase,
                requiresAuth: true,
              },
            },
          ],
        },
      ],
    },
  ];
}
