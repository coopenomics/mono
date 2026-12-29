import type { Mutations, Queries } from '@coopenomics/sdk';

export type IAgenda = Queries.Agenda.GetAgenda.IOutput[typeof Queries.Agenda.GetAgenda.name][number];
export type IGetAgendaInput = Queries.Agenda.GetAgenda.IInput;

export type IGetAgendaCommentsOutput =
  Queries.Agenda.GetAgendaComments.IOutput[typeof Queries.Agenda.GetAgendaComments.name];
export type IAgendaComment = IGetAgendaCommentsOutput['items'][number];
export type ICouncilMember =
  Queries.Agenda.GetCouncilMembers.IOutput[typeof Queries.Agenda.GetCouncilMembers.name][number];

export type ICreateAgendaCommentInput = Mutations.Agenda.CreateAgendaComment.IInput['data'];
export type IUpdateAgendaCommentInput = Mutations.Agenda.UpdateAgendaComment.IInput['data'];
export type IDeleteAgendaCommentInput = Mutations.Agenda.DeleteAgendaComment.IInput['data'];
