import { Injectable, Inject, Logger } from '@nestjs/common';
import { SOVIET_BLOCKCHAIN_PORT, SovietBlockchainPort } from '~/domain/common/ports/soviet-blockchain.port';
import { SovietContract } from 'cooptypes';
import type { TransactResult } from '@wharfkit/session';
import { AuthorizeDecisionInputDTO } from '../dto/authorize-decision-input.dto';
import { DeclineDecisionInputDTO } from '../dto/decline-decision-input.dto';
import { DomainError, DomainToBlockchainUtils } from '@coopenomics/extension-kit';
import {
  DECISION_DECLINE_REASON_REPOSITORY,
  type DecisionDeclineReasonRepository,
} from '~/domain/decision/repositories/decision-decline-reason.repository';

@Injectable()
export class DecisionInteractor {
  private readonly logger = new Logger(DecisionInteractor.name);

  constructor(
    @Inject(SOVIET_BLOCKCHAIN_PORT) private readonly sovietBlockchainPort: SovietBlockchainPort,
    private readonly domainToBlockchainUtils: DomainToBlockchainUtils,
    @Inject(DECISION_DECLINE_REASON_REPOSITORY) private readonly declineReasons: DecisionDeclineReasonRepository
  ) {}

  async authorizeDecision(data: AuthorizeDecisionInputDTO): Promise<TransactResult> {
    // Предпроверка до цепи: при повторном клике или параллельной работе робота
    // совета исполненное решение уже удалено из `soviet::decisions`, и сырой
    // отказ цепи «Документ не найден» давал бы HTTP 500 и событие в GlitchTip.
    const existing = await this.sovietBlockchainPort.getDecision(data.coopname, String(data.decision_id));
    if (!existing) {
      throw DomainError.conflict('SOVIET_DECISION_NOT_FOUND', { decisionId: data.decision_id });
    }
    if (existing.authorized) {
      throw DomainError.conflict('SOVIET_DECISION_ALREADY_AUTHORIZED', { decisionId: data.decision_id });
    }

    const authorizeData: SovietContract.Actions.Decisions.Authorize.IAuthorize = {
      coopname: data.coopname,
      chairman: data.chairman,
      decision_id: data.decision_id,
      document: this.domainToBlockchainUtils.convertSignedDocumentToBlockchainFormat(data.document),
      // Председатель подписал протокол сам, своим активным ключом. Подпись
      // робота по разрешению автоматизации проводит расширение робота, не этот путь.
      permission: 'active',
    };

    const execData: SovietContract.Actions.Decisions.Exec.IExec = {
      // executer — аудит-метка инициатора; авторизация транзакции идёт ключом кооператива.
      executer: data.chairman,
      coopname: data.coopname,
      decision_id: data.decision_id,
    };

    return await this.sovietBlockchainPort.authorizeDecision(authorizeData, execData);
  }

  /**
   * Отклонение решения по большинству «против». Пояснение председателя (если
   * написано) пишется в базу ДО транзакции: обратный вызов отклонения
   * расширение разбирает сразу, и пояснение к этому моменту уже должно быть
   * на месте. Отклонение в цепи не прошло — пояснение снимается, иначе оно
   * приписалось бы к будущему снятию того же вопроса по сроку.
   */
  async declineDecision(data: DeclineDecisionInputDTO, declinedBy: string | null = null): Promise<TransactResult> {
    const declineData: SovietContract.Actions.Decisions.Declinedec.IDeclineDecision = {
      coopname: data.coopname,
      decision_id: data.decision_id,
    };

    const reason = data.reason?.trim() ?? '';
    const previous = reason ? await this.declineReasons.findEntry(data.coopname, data.decision_id) : null;
    if (reason) await this.declineReasons.save(data.coopname, data.decision_id, reason, declinedBy);
    try {
      return await this.sovietBlockchainPort.declineDecision(declineData);
    } catch (error) {
      if (reason) {
        try {
          if (previous) {
            await this.declineReasons.save(
              data.coopname,
              data.decision_id,
              previous.reason,
              previous.declinedBy,
            );
          } else {
            await this.declineReasons.remove(data.coopname, data.decision_id);
          }
        } catch (cleanupError: any) {
          this.logger.error(
            `Не удалось вернуть пояснение к решению ${data.decision_id} (${data.coopname}): ${cleanupError?.message ?? cleanupError}`,
          );
        }
      }
      throw error;
    }
  }
}
