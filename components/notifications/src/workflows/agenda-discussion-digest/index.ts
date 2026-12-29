import { z } from 'zod';
import { BaseWorkflowPayload, WorkflowDefinition } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { createEmailStep, createInAppStep, createPushStep } from '../../base/defaults';
import { nt } from '../../i18n';

export const agendaDiscussionDigestPayloadSchema = z.object({
  coopname: z.string(),
  coopShortName: z.string(),
  decision_id: z.string(),
  questionTitle: z.string(),
  messagesCount: z.number().int().min(1),
  authorsSummary: z.string(),
  hasMention: z.boolean(),
  previewText: z.string(),
  discussionUrl: z.string(),
  batchKey: z.string(),
});

export type IPayload = z.infer<typeof agendaDiscussionDigestPayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('agendaDiscussionDigest.name');
export const id = 'obsuzhdenie-voprosa-povestki-soveta';

export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder
  .create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('agendaDiscussionDigest')
  .description(nt('agendaDiscussionDigest.description'))
  .payloadSchema(agendaDiscussionDigestPayloadSchema)
  .tags(['member'])
  .addSteps([
    createEmailStep(
      'agenda-discussion-digest-email',
      nt('agendaDiscussionDigest.email.subject'),
      nt('agendaDiscussionDigest.email.body')
    ),
    createInAppStep(
      'agenda-discussion-digest-inapp',
      nt('agendaDiscussionDigest.inApp.subject'),
      nt('agendaDiscussionDigest.inApp.body')
    ),
    createPushStep(
      'agenda-discussion-digest-push',
      nt('agendaDiscussionDigest.push.subject'),
      nt('agendaDiscussionDigest.push.body')
    ),
  ])
  .build();
