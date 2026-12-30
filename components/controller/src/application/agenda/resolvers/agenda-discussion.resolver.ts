import { UseGuards } from '@nestjs/common';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  CurrentUser,
  GqlJwtAuthGuard,
  PaginationInputDTO,
  PaginationResult,
  RequireRight,
  RightsGuard,
  createPaginationResult,
} from '@coopenomics/extension-kit';
import type { IMonoAccount } from '@coopenomics/innercoop';
import { AgendaCommentDTO } from '../dto/agenda-comment.dto';
import {
  CreateAgendaCommentInputDTO,
  DeleteAgendaCommentInputDTO,
  UpdateAgendaCommentInputDTO,
} from '../dto/agenda-comment-input.dto';
import { CouncilMemberDTO } from '../dto/council-member.dto';
import { AgendaDiscussionService } from '../services/agenda-discussion.service';

const PaginatedAgendaCommentsResult = createPaginationResult(AgendaCommentDTO, 'PaginatedAgendaComments');

@Resolver()
export class AgendaDiscussionResolver {
  constructor(private readonly discussionService: AgendaDiscussionService) {}

  @Query(() => PaginatedAgendaCommentsResult, {
    name: 'getAgendaComments',
    description: 'Получить сообщения обсуждения вопроса повестки совета с пагинацией',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Agenda', 'read')
  async getAgendaComments(
    @Args('decision_id', { type: () => Int, description: 'Номер решения совета' }) decision_id: number,
    @Args('options', { nullable: true, description: 'Параметры пагинации и сортировки' }) options?: PaginationInputDTO
  ): Promise<PaginationResult<AgendaCommentDTO>> {
    return this.discussionService.getComments(decision_id, options);
  }

  @Query(() => [CouncilMemberDTO], {
    name: 'getCouncilMembers',
    description: 'Получить список действующих членов совета кооператива',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Agenda', 'read')
  async getCouncilMembers(): Promise<CouncilMemberDTO[]> {
    return this.discussionService.getCouncilMembers();
  }

  @Mutation(() => AgendaCommentDTO, {
    name: 'createAgendaComment',
    description: 'Добавить сообщение в обсуждение вопроса повестки совета',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Agenda', 'comment')
  async createAgendaComment(
    @Args('data', { type: () => CreateAgendaCommentInputDTO }) data: CreateAgendaCommentInputDTO,
    @CurrentUser() currentUser: IMonoAccount
  ): Promise<AgendaCommentDTO> {
    return this.discussionService.createComment(currentUser.username, data.decision_id, data.body, data.mentions);
  }

  @Mutation(() => AgendaCommentDTO, {
    name: 'updateAgendaComment',
    description: 'Редактировать собственное сообщение в обсуждении вопроса повестки совета',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Agenda', 'comment')
  async updateAgendaComment(
    @Args('data', { type: () => UpdateAgendaCommentInputDTO }) data: UpdateAgendaCommentInputDTO,
    @CurrentUser() currentUser: IMonoAccount
  ): Promise<AgendaCommentDTO> {
    return this.discussionService.updateComment(currentUser.username, data.id, data.body, data.mentions);
  }

  @Mutation(() => Boolean, {
    name: 'deleteAgendaComment',
    description: 'Удалить собственное сообщение в обсуждении вопроса повестки совета',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Agenda', 'comment')
  async deleteAgendaComment(
    @Args('data', { type: () => DeleteAgendaCommentInputDTO }) data: DeleteAgendaCommentInputDTO,
    @CurrentUser() currentUser: IMonoAccount
  ): Promise<boolean> {
    return this.discussionService.deleteComment(currentUser.username, data.id);
  }

  @Mutation(() => Boolean, {
    name: 'markAgendaDiscussionRead',
    description: 'Отметить обсуждение вопроса повестки совета прочитанным для текущего члена совета',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Agenda', 'comment')
  async markAgendaDiscussionRead(
    @Args('decision_id', { type: () => Int, description: 'Номер решения совета' }) decision_id: number,
    @CurrentUser() currentUser: IMonoAccount
  ): Promise<boolean> {
    return this.discussionService.markRead(currentUser.username, decision_id);
  }
}
