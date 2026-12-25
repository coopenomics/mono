import { WorkflowDefinition, BaseWorkflowPayload } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { z } from 'zod';
import { createEmailStep, createInAppStep, createPushStep } from '../../base/defaults';
import { nt } from '../../i18n';

// Предупреждение кооперативу о низком остатке кошелька членских взносов
// (запас ≤ 3 дней расхода на документооборот, при этом остаток ≥ 50 ₽).
export const billingBalanceLowPayloadSchema = z.object({
  coopName: z.string(), // отображаемое имя кооператива
  balance: z.string(), // текущий остаток кошелька членских взносов, ₽
  daysLeft: z.number(), // расчётный запас дней при текущем расходе
  walletUrl: z.string(), // ссылка на экран пополнения кошелька
});

export type IPayload = z.infer<typeof billingBalanceLowPayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('billingBalanceLow.name');
export const id = 'nizkiy-ostatok-koshelka-chlenskih-vznosov';

export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder
  .create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('billingBalanceLow')
  .description(nt('billingBalanceLow.description'))
  .payloadSchema(billingBalanceLowPayloadSchema)
  .tags(['billing'])
  .addSteps([
    createEmailStep('billing-balance-low-email', nt('billingBalanceLow.email.subject'), nt('billingBalanceLow.email.body')),
    createInAppStep('billing-balance-low-in-app', nt('billingBalanceLow.inApp.subject'), nt('billingBalanceLow.inApp.body')),
    createPushStep('billing-balance-low-push', nt('billingBalanceLow.push.subject'), nt('billingBalanceLow.push.body')),
  ])
  .build();
