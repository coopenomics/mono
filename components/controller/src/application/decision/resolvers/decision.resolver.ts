import { Resolver, Mutation, Args } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { GqlJwtAuthGuard, TransactionDTO, RequireRight, RightsGuard, CurrentUser } from '@coopenomics/extension-kit';
import type { IMonoAccount } from '@coopenomics/innercoop';
import { DecisionService } from '../services/decision.service';
import { AuthorizeDecisionInputDTO } from '../dto/authorize-decision-input.dto';
import { DeclineDecisionInputDTO } from '../dto/decline-decision-input.dto';

@Resolver()
export class DecisionResolver {
  constructor(private readonly decisionService: DecisionService) {}

  @Mutation(() => TransactionDTO, {
    name: 'authorizeDecision',
    description: 'Утвердить и исполнить решение совета',
  })
  // Председатель утверждает пакеты по 20–50 решений подряд: порог 60/мин (как у
  // генерации документов) сохраняет защиту от флуда и не стопорит разбор повестки.
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Decision', 'authorize')
  async authorizeDecision(
    @Args('data', { type: () => AuthorizeDecisionInputDTO }) data: AuthorizeDecisionInputDTO
  ): Promise<TransactionDTO> {
    return this.decisionService.authorizeDecision(data);
  }

  @Mutation(() => TransactionDTO, {
    name: 'declineDecision',
    description: 'Отклонить решение совета по отрицательному консенсусу (большинство голосов против); председатель может пояснить отказ',
  })
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Decision', 'authorize')
  async declineDecision(
    @Args('data', { type: () => DeclineDecisionInputDTO }) data: DeclineDecisionInputDTO,
    @CurrentUser() currentUser: IMonoAccount
  ): Promise<TransactionDTO> {
    return this.decisionService.declineDecision(data, currentUser?.username ?? null);
  }
}
