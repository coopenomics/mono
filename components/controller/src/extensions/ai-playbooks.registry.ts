/**
 * Единый реестр инструкций (плейбуков) для ИИ-помощника от всех встроенных расширений.
 * Каждое расширение объявляет свой `<ext>.ai-playbook.ts` без перекрёстных импортов;
 * этот файл в корне `extensions/` собирает их для передачи в AiAssistantExtensionModule.
 *
 * Полноту реестра контролирует храповик `scripts/check-ai-playbooks.mjs` (`pnpm check:ai-playbooks`).
 */
import { AI_PLAYBOOK as chairmanPlaybook } from './chairman/chairman.ai-playbook';
import { AI_PLAYBOOK as reportsPlaybook } from './reports/reports.ai-playbook';
import { AI_PLAYBOOK as expensesPlaybook } from './expenses/expenses.ai-playbook';
import { AI_PLAYBOOK as participantPlaybook } from './participant/participant.ai-playbook';
import { AI_PLAYBOOK as cashierPlaybook } from './cashier/cashier.ai-playbook';
import { AI_PLAYBOOK as capitalPlaybook } from './ai-assistant/capital.ai-playbook';
import { AI_PLAYBOOK as appsCatalogProxyPlaybook } from './apps-catalog-proxy/apps-catalog-proxy.ai-playbook';
import { AI_PLAYBOOK as federationPlaybook } from './federation/federation.ai-playbook';

export const EXTENSION_AI_PLAYBOOKS = [
  chairmanPlaybook,
  reportsPlaybook,
  expensesPlaybook,
  participantPlaybook,
  cashierPlaybook,
  capitalPlaybook,
  appsCatalogProxyPlaybook,
  federationPlaybook,
] as const;
