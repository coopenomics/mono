import { WorkflowDefinition, type BaseWorkflowPayload } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { z } from 'zod';
import { createEmailStep, createInAppStep, createPushStep } from '../../base/defaults';
import { nt } from '../../i18n';

/**
 * Приглашение пайщика в проект или компонент программы «Благорост» с указанием
 * назначаемых ролей (0C1-23). Необязательный текст комментария показывается
 * только если пригласивший его заполнил.
 */
export const capitalProjectInvitationCreatedPayloadSchema = z.object({
  inviterName: z.string(),
  entityKind: z.string(),
  projectTitle: z.string(),
  rolesLabel: z.string(),
  message: z.string().optional(),
  coopShortName: z.string(),
  deepLinkUrl: z.string(),
});

export type IPayload = z.infer<typeof capitalProjectInvitationCreatedPayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('capitalProjectInvitationCreated.name');
// Идентификатор закреплён: на него ссылаются подписки и журнал уведомлений. Не менять.
export const id = 'priglashenie-v-proekt-blagorosta';

export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder.create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('capitalProjectInvitationCreated')
  .description(nt('capitalProjectInvitationCreated.description'))
  .payloadSchema(capitalProjectInvitationCreatedPayloadSchema)
  .tags(['capital', 'contributor'])
  .addSteps([
    createEmailStep(
      'capital-project-invitation-created-email',
      nt('capitalProjectInvitationCreated.email.subject'),
      nt('capitalProjectInvitationCreated.email.body')
    ),
    createInAppStep(
      'capital-project-invitation-created-notification',
      nt('capitalProjectInvitationCreated.inApp.subject'),
      nt('capitalProjectInvitationCreated.inApp.body')
    ),
    createPushStep(
      'capital-project-invitation-created-push',
      nt('capitalProjectInvitationCreated.push.subject'),
      nt('capitalProjectInvitationCreated.push.body')
    ),
  ])
  .build();
