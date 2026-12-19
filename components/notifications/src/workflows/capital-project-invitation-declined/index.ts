import { WorkflowDefinition, type BaseWorkflowPayload } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { z } from 'zod';
import { createEmailStep, createInAppStep, createPushStep } from '../../base/defaults';
import { nt } from '../../i18n';

/**
 * Уведомление инициатору приглашения: пайщик отклонил приглашение
 * в проект или компонент программы «Благорост» (0C1-23).
 */
export const capitalProjectInvitationDeclinedPayloadSchema = z.object({
  inviteeName: z.string(),
  entityKind: z.string(),
  projectTitle: z.string(),
  roleLabel: z.string(),
  coopShortName: z.string(),
  deepLinkUrl: z.string(),
});

export type IPayload = z.infer<typeof capitalProjectInvitationDeclinedPayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('capitalProjectInvitationDeclined.name');
// Идентификатор закреплён: на него ссылаются подписки и журнал уведомлений. Не менять.
export const id = 'priglashenie-v-proekt-otkloneno';

export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder.create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('capitalProjectInvitationDeclined')
  .description(nt('capitalProjectInvitationDeclined.description'))
  .payloadSchema(capitalProjectInvitationDeclinedPayloadSchema)
  .tags(['capital', 'contributor'])
  .addSteps([
    createEmailStep(
      'capital-project-invitation-declined-email',
      nt('capitalProjectInvitationDeclined.email.subject'),
      nt('capitalProjectInvitationDeclined.email.body')
    ),
    createInAppStep(
      'capital-project-invitation-declined-notification',
      nt('capitalProjectInvitationDeclined.inApp.subject'),
      nt('capitalProjectInvitationDeclined.inApp.body')
    ),
    createPushStep(
      'capital-project-invitation-declined-push',
      nt('capitalProjectInvitationDeclined.push.subject'),
      nt('capitalProjectInvitationDeclined.push.body')
    ),
  ])
  .build();
