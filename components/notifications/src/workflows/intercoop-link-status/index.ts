import { z } from 'zod';
import { WorkflowDefinition, type BaseWorkflowPayload } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { createEmailStep, createInAppStep, createPushStep } from '../../base/defaults';
import { nt } from '../../i18n';

/** Событие изменения состояния федеративной связи кооператива. */
export const intercoopLinkStatusPayloadSchema = z.object({
  peer: z.string(),
  reasonCode: z.string(),
  recovered: z.boolean(),
  time: z.string(),
  url: z.string(),
});

export type IPayload = z.infer<typeof intercoopLinkStatusPayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('intercoopLinkStatus.name');
// Идентификатор закреплён: на него ссылаются подписки на уведомления.
export const id = 'sostoyanie-federativnoy-svyazi';

export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder
  .create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('intercoopLinkStatus')
  .description(nt('intercoopLinkStatus.description'))
  .payloadSchema(intercoopLinkStatusPayloadSchema)
  .tags(['chairman'])
  .addSteps([
    createEmailStep(
      'intercoop-link-status-email',
      nt('intercoopLinkStatus.email.subject'),
      nt('intercoopLinkStatus.email.body'),
    ),
    createInAppStep(
      'intercoop-link-status-notification',
      nt('intercoopLinkStatus.inApp.subject'),
      nt('intercoopLinkStatus.inApp.body'),
    ),
    createPushStep(
      'intercoop-link-status-push',
      nt('intercoopLinkStatus.push.subject'),
      nt('intercoopLinkStatus.push.body'),
    ),
  ])
  .build();
