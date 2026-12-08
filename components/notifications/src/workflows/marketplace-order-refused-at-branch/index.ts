import { WorkflowDefinition } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { z } from 'zod';
import { BaseWorkflowPayload } from '../../types';
import { createEmailStep, createInAppStep, createPushStep } from '../../base/defaults';
import { nt } from '../../i18n';

/**
 * Пайщик не забрал заказ в срок хранения на участке выдачи, и оператор
 * участка оформил отказ от получения (п. 4.4.5 Положения ЦПП «Стол заказов»,
 * задача 99D-39). Пайщику — какая часть удержана и какая возвращена.
 */
export const marketplaceOrderRefusedAtBranchPayloadSchema = z.object({
  ordererName: z.string(),
  productName: z.string(),
  kuName: z.string(),
  retained: z.string(),
  returned: z.string(),
  coopname: z.string(),
  order_id: z.string(),
  deepLinkUrl: z.string().optional(),
});

export type IPayload = z.infer<typeof marketplaceOrderRefusedAtBranchPayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('marketplaceOrderRefusedAtBranch.name');
// Идентификатор закреплён: на него ссылаются подписки. Не менять.
export const id = 'otkaz-ot-polucheniya-zakaza';

export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder
  .create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('marketplaceOrderRefusedAtBranch')
  .description(nt('marketplaceOrderRefusedAtBranch.description'))
  .payloadSchema(marketplaceOrderRefusedAtBranchPayloadSchema)
  .tags(['marketplace', 'orderer'])
  .addSteps([
    createEmailStep(
      'marketplace-order-refused-at-branch-email',
      nt('marketplaceOrderRefusedAtBranch.email.subject'),
      nt('marketplaceOrderRefusedAtBranch.email.body')
    ),
    createInAppStep(
      'marketplace-order-refused-at-branch-notification',
      nt('marketplaceOrderRefusedAtBranch.inApp.subject'),
      nt('marketplaceOrderRefusedAtBranch.inApp.body')
    ),
    createPushStep(
      'marketplace-order-refused-at-branch-push',
      nt('marketplaceOrderRefusedAtBranch.push.subject'),
      nt('marketplaceOrderRefusedAtBranch.push.body')
    ),
  ])
  .build();
