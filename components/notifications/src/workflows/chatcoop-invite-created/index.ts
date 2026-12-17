import { WorkflowDefinition } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { z } from 'zod';
import { BaseWorkflowPayload } from '../../types';
import { createEmailStep } from '../../base/defaults';
import { nt } from '../../i18n';

export const chatcoopInviteCreatedPayloadSchema = z.object({
  coopShortName: z.string(),
  inviterDisplayName: z.string(),
  email: z.string(),
  matrixUsername: z.string(),
  password: z.string(),
  homeserver: z.string(),
});

export type IPayload = z.infer<typeof chatcoopInviteCreatedPayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('chatcoopInviteCreated.name');
export const id = 'priglashenie-v-kooperativnyy-messendzher';

export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder.create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('chatcoopInviteCreated')
  .description(nt('chatcoopInviteCreated.description'))
  .payloadSchema(chatcoopInviteCreatedPayloadSchema)
  .tags(['user'])
  .addSteps([
    createEmailStep(
      'chatcoop-invite-created-email',
      nt('chatcoopInviteCreated.email.subject'),
      nt('chatcoopInviteCreated.email.body')
    ),
  ])
  .build();
