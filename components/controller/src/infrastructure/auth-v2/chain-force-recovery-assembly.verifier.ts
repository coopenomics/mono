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

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function acceptedQuestionsFrom(source: unknown): ForceRecoveryAssemblyQuestion[] {
  if (!Array.isArray(source)) return [];
  return (source as Array<Record<string, any>>)
    .filter((result) => isTruthy(result?.accepted))
    .map((result) => ({
      number: Number.isFinite(Number(result?.number)) ? Number(result.number) : undefined,
      title: optionalText(result?.title),
      decision: optionalText(result?.decision),
      context: optionalText(result?.context),
    }))
    .filter((question) => Boolean(question.title || question.decision || question.context));
}

function isNewDecisionAction(action: { account: string; name: string }): boolean {
  return (
    action.account === MeetContract.contractName.production &&
    action.name === MeetContract.Actions.NewDecision.actionName
  );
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
    const decisionAction = actions.find(isNewDecisionAction);
    if (!decisionAction?.data) return null;

    const data = decisionAction.data as Record<string, any>;
    const hash = asText(data.hash).toUpperCase();
    const chainCoopname = asText(data.coopname);
    const processed = await this.processedForCoop(hash, chainCoopname);
    const sourceResults = processed ? processed.results : data.results;

    return {
      txId: normalized.toLowerCase(),
      coopname: chainCoopname || String(processed?.coopname ?? ''),
      quorumPassed: isTruthy(data.quorum_passed) && (!processed || Boolean(processed.quorum_passed)),
      acceptedQuestions: acceptedQuestionsFrom(sourceResults),
    };
  }

  /**
   * `meet_processed` ключуется глобальным хешем, а собрания уникальны только внутри
   * кооператива: строку с чужим coopname не берём — только раскрытые тексты этого же
   * решения. Кворум и кооператив всегда сверяем с действием цепи.
   */
  private async processedForCoop(hash: string, chainCoopname: string) {
    if (!hash) return null;
    const loaded = await this.processed.findByHash(hash).catch(() => null);
    if (!loaded || String(loaded.coopname) !== chainCoopname) return null;
    return loaded;
  }
}
