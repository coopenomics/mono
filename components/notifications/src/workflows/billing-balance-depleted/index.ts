import { WorkflowDefinition, BaseWorkflowPayload } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { z } from 'zod';
import { createEmailStep, createInAppStep, createPushStep } from '../../base/defaults';
import { nt } from '../../i18n';

// Срочное уведомление кооперативу: остаток кошелька членских взносов ниже 50 ₽,
// средств недостаточно для автоматического пополнения ресурса документооборота.
export const billingBalanceDepletedPayloadSchema = z.object({
  coopName: z.string(), // отображаемое имя кооператива
  balance: z.string(), // текущий остаток кошелька членских взносов, ₽
  walletUrl: z.string(), // ссылка на экран пополнения кошелька
});

export type IPayload = z.infer<typeof billingBalanceDepletedPayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('billingBalanceDepleted.name');
export const id = 'zakonchilis-sredstva-dlya-dokumentooborota';

export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder
  .create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('billingBalanceDepleted')
  .description(nt('billingBalanceDepleted.description'))
  .payloadSchema(billingBalanceDepletedPayloadSchema)
  .tags(['billing'])
  .addSteps([
    createEmailStep('billing-balance-depleted-email', nt('billingBalanceDepleted.email.subject'), nt('billingBalanceDepleted.email.body')),
    createInAppStep('billing-balance-depleted-in-app', nt('billingBalanceDepleted.inApp.subject'), nt('billingBalanceDepleted.inApp.body')),
    createPushStep('billing-balance-depleted-push', nt('billingBalanceDepleted.push.subject'), nt('billingBalanceDepleted.push.body')),
  ])
  .build();
