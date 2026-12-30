import { WorkflowDefinition, type BaseWorkflowPayload } from '../../types';
import { WorkflowBuilder } from '../../base/workflow-builder';
import { createEmailStep } from '../../base/defaults';
import { nt } from '../../i18n';
import { z } from 'zod';

// Схема для data-export-verification-code (step-up 2FA для экспорта реестров и документов)
export const dataExportVerificationCodePayloadSchema = z.object({
  /** Одноразовый 6-значный код подтверждения экспорта. */
  code: z.string(),
  /** Краткое описание состава выгрузки (разделы). */
  scopeLabel: z.string(),
  /** Срок действия кода человеческим языком («10 минут»). */
  ttl: z.string(),
});

export type IPayload = z.infer<typeof dataExportVerificationCodePayloadSchema>;

export interface IWorkflow extends BaseWorkflowPayload, IPayload {}

export const name = nt('dataExportVerificationCode.name');
export const id = 'kod-podtverzhdeniya-eksporta-dannykh';

/**
 * Email-only: одноразовый код подтверждения операции экспорта не должен оседать
 * в in-app Центре уведомлений.
 */
export const workflow: WorkflowDefinition<IWorkflow> = WorkflowBuilder
  .create<IWorkflow>()
  .name(name)
  .workflowId(id)
  .i18nKey('dataExportVerificationCode')
  .description(nt('dataExportVerificationCode.description'))
  .payloadSchema(dataExportVerificationCodePayloadSchema)
  .tags(['auth', 'security'])
  .addSteps([
    createEmailStep(
      'data-export-verification-code-email',
      nt('dataExportVerificationCode.email.subject'),
      nt('dataExportVerificationCode.email.body')
    ),
  ])
  .build();
