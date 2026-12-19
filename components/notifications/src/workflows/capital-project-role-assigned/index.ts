import { WorkflowDefinition, type BaseWorkflowPayload } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { z } from 'zod';
import { createEmailStep, createInAppStep, createPushStep } from '../../base/defaults';
import { nt } from '../../i18n';

/**
 * Уведомление пайщику о назначении роли (Соавтор, Исполнитель, Мастер)
 * в проекте или компоненте программы «Благорост» — после утверждения допуска
 * председателем совета либо сразу при наличии действующего допуска (0C1-23).
 */
export const capitalProjectRoleAssignedPayloadSchema = z.object({
  entityKindLocative: z.string(),
  entityKindAccusative: z.string(),
  projectTitle: z.string(),
  rolesLabel: z.string(),
  viaClearanceApproval: z.boolean().optional(),
  coopShortName: z.string(),
  deepLinkUrl: z.string(),
});

export type IPayload = z.infer<typeof capitalProjectRoleAssignedPayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('capitalProjectRoleAssigned.name');
// Идентификатор закреплён: на него ссылаются подписки и журнал уведомлений. Не менять.
export const id = 'rol-v-proekte-blagorosta-naznachena';

export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder.create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('capitalProjectRoleAssigned')
  .description(nt('capitalProjectRoleAssigned.description'))
  .payloadSchema(capitalProjectRoleAssignedPayloadSchema)
  .tags(['capital', 'contributor'])
  .addSteps([
    createEmailStep(
      'capital-project-role-assigned-email',
      nt('capitalProjectRoleAssigned.email.subject'),
      nt('capitalProjectRoleAssigned.email.body')
    ),
    createInAppStep(
      'capital-project-role-assigned-notification',
      nt('capitalProjectRoleAssigned.inApp.subject'),
      nt('capitalProjectRoleAssigned.inApp.body')
    ),
    createPushStep(
      'capital-project-role-assigned-push',
      nt('capitalProjectRoleAssigned.push.subject'),
      nt('capitalProjectRoleAssigned.push.body')
    ),
  ])
  .build();
