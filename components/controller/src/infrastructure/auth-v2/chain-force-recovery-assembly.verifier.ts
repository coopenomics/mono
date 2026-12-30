import { Inject, Injectable } from '@nestjs/common';
import { MeetContract } from 'cooptypes';
import { ACTION_REPOSITORY_PORT, type ActionRepositoryPort } from '~/domain/parser/ports/action-repository.port';
import { MEET_PROCESSED_REPOSITORY, type MeetProcessedRepository } from '~/domain/meet/repositories/meet-processed.repository';
import type {
  ForceRecoveryAssemblyDecision,
  ForceRecoveryAssemblyQuestion,
  IForceRecoveryAssemblyVerifier,
} from '~/domain/auth-v2/ports/force-recovery-assembly.port';

function isTruthy(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * Решение общего собрания из журнала действий цепи (CoopID, Story 6.9).
 *
 * В транзакции подписания протокола председателем (`signbypresid`) контракт `meet`
 * выпускает inline-действие `newgdecision` с кооперативом, итогами вопросов и
 * признаком кворума. Тексты вопросов лежат в цепи хешами, а их раскрытые значения
 * сохраняет `meet_processed` при обработке события. Возвращаем только принятые
 * вопросы; привязку к конкретному пайщику и кооперативу проверяет приложение.
 */
@Injectable()
export class ChainForceRecoveryAssemblyVerifier implements IForceRecoveryAssemblyVerifier {
  constructor(
    @Inject(ACTION_REPOSITORY_PORT) private readonly actions: ActionRepositoryPort,
    @Inject(MEET_PROCESSED_REPOSITORY) private readonly processed: MeetProcessedRepository,
  ) {}

  async findByTransactionId(txId: string): Promise<ForceRecoveryAssemblyDecision | null> {
    const normalized = txId.trim();
    if (!/^[0-9a-f]{64}$/i.test(normalized)) return null;

    const actions = await this.actions.findByTransactionId(normalized);
    const decisionAction = actions.find(
      (action) =>
        action.account === MeetContract.contractName.production &&
        action.name === MeetContract.Actions.NewDecision.actionName,
    );
    if (!decisionAction?.data) return null;

    const data = decisionAction.data as Record<string, any>;
    const hash = typeof data.hash === 'string' ? data.hash.toUpperCase() : '';
    const processed = hash ? await this.processed.findByHash(hash).catch(() => null) : null;

    const sourceResults: any[] = Array.isArray(processed?.results)
      ? (processed.results as any[])
      : Array.isArray(data.results)
        ? data.results
        : [];

    const acceptedQuestions: ForceRecoveryAssemblyQuestion[] = sourceResults
      .filter((result) => isTruthy(result?.accepted))
      .map((result) => ({
        number: Number.isFinite(Number(result?.number)) ? Number(result.number) : undefined,
        title: typeof result?.title === 'string' ? result.title : undefined,
        decision: typeof result?.decision === 'string' ? result.decision : undefined,
        context: typeof result?.context === 'string' ? result.context : undefined,
      }))
      .filter((question) => Boolean(question.title || question.decision || question.context));

    return {
      txId: normalized.toLowerCase(),
      coopname: String(processed?.coopname ?? data.coopname ?? ''),
      quorumPassed: processed ? Boolean(processed.quorum_passed) : isTruthy(data.quorum_passed),
      acceptedQuestions,
    };
  }
}
