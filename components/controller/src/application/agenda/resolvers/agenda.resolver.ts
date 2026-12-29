import { Resolver, Query, Args, Int } from '@nestjs/graphql';
import { CurrentUser, GqlJwtAuthGuard, RequireRight, RightsGuard } from '@coopenomics/extension-kit';
import type { IMonoAccount } from '@coopenomics/innercoop';
import { UseGuards } from '@nestjs/common';
import { AgendaService } from '../services/agenda.service';
import { AgendaWithDocumentsDTO } from '../dto/agenda-with-documents.dto';

@Resolver()
export class AgendaResolver {
  constructor(private readonly agendaService: AgendaService) {}

  @Query(() => [AgendaWithDocumentsDTO], {
    name: 'getAgenda',
    description: 'Получить список вопросов совета кооператива для голосования',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Agenda', 'read')
  async getAgenda(@CurrentUser() currentUser?: IMonoAccount): Promise<AgendaWithDocumentsDTO[]> {
    return this.agendaService.getAgenda(currentUser?.username ?? '');
  }

  @Query(() => AgendaWithDocumentsDTO, {
    name: 'getAgendaItem',
    nullable: true,
    description: 'Получить один вопрос повестки совета по номеру решения',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Agenda', 'read')
  async getAgendaItem(
    @Args('decision_id', { type: () => Int, description: 'Номер решения совета' }) decision_id: number,
    @CurrentUser() currentUser?: IMonoAccount
  ): Promise<AgendaWithDocumentsDTO | null> {
    return this.agendaService.getAgendaItem(decision_id, currentUser?.username ?? '');
  }

  @Query(() => Int, {
    name: 'getAgendaUnvotedCount',
    description: 'Количество вопросов повестки совета без голоса текущего члена совета',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Agenda', 'read')
  async getAgendaUnvotedCount(@CurrentUser() currentUser: IMonoAccount): Promise<number> {
    return this.agendaService.getAgendaUnvotedCount(currentUser?.username ?? '');
  }
}
