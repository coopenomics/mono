import { client } from 'src/shared/api/client';
import { Mutations, Queries } from '@coopenomics/sdk';
import type {
  IAgenda,
  IAgendaComment,
  ICouncilMember,
  ICreateAgendaCommentInput,
  IDeleteAgendaCommentInput,
  IGetAgendaCommentsOutput,
  IGetAgendaInput,
  IUpdateAgendaCommentInput,
} from '../model';

async function loadAgenda(data: IGetAgendaInput): Promise<IAgenda[]> {
  const { [Queries.Agenda.GetAgenda.name]: output } = await client.Query(
    Queries.Agenda.GetAgenda.query,
    {
      variables: {
        data,
      },
    },
  );

  return output;
}

async function loadAgendaItem(decision_id: number): Promise<IAgenda | null> {
  const variables: Queries.Agenda.GetAgendaItem.IInput = { decision_id };
  const { [Queries.Agenda.GetAgendaItem.name]: output } = await client.Query(
    Queries.Agenda.GetAgendaItem.query,
    { variables },
  );

  return output ?? null;
}

async function loadAgendaUnvotedCount(): Promise<number> {
  const { [Queries.Agenda.GetAgendaUnvotedCount.name]: output } = await client.Query(
    Queries.Agenda.GetAgendaUnvotedCount.query,
  );

  return Number(output ?? 0);
}

async function loadAgendaComments(
  decision_id: number,
  options?: Queries.Agenda.GetAgendaComments.IInput['options'],
): Promise<IGetAgendaCommentsOutput> {
  const variables: Queries.Agenda.GetAgendaComments.IInput = { decision_id, options };
  const { [Queries.Agenda.GetAgendaComments.name]: output } = await client.Query(
    Queries.Agenda.GetAgendaComments.query,
    { variables },
  );

  return output;
}

async function loadCouncilMembers(): Promise<ICouncilMember[]> {
  const { [Queries.Agenda.GetCouncilMembers.name]: output } = await client.Query(
    Queries.Agenda.GetCouncilMembers.query,
  );

  return output;
}

async function createAgendaComment(data: ICreateAgendaCommentInput): Promise<IAgendaComment> {
  const { [Mutations.Agenda.CreateAgendaComment.name]: output } = await client.Mutation(
    Mutations.Agenda.CreateAgendaComment.mutation,
    { variables: { data } },
  );

  return output;
}

async function updateAgendaComment(data: IUpdateAgendaCommentInput): Promise<IAgendaComment> {
  const { [Mutations.Agenda.UpdateAgendaComment.name]: output } = await client.Mutation(
    Mutations.Agenda.UpdateAgendaComment.mutation,
    { variables: { data } },
  );

  return output;
}

async function deleteAgendaComment(data: IDeleteAgendaCommentInput): Promise<boolean> {
  const { [Mutations.Agenda.DeleteAgendaComment.name]: output } = await client.Mutation(
    Mutations.Agenda.DeleteAgendaComment.mutation,
    { variables: { data } },
  );

  return Boolean(output);
}

async function markAgendaDiscussionRead(decision_id: number): Promise<boolean> {
  const variables: Mutations.Agenda.MarkAgendaDiscussionRead.IInput = { decision_id };
  const { [Mutations.Agenda.MarkAgendaDiscussionRead.name]: output } = await client.Mutation(
    Mutations.Agenda.MarkAgendaDiscussionRead.mutation,
    { variables },
  );

  return Boolean(output);
}

export const api = {
  loadAgenda,
  loadAgendaItem,
  loadAgendaUnvotedCount,
  loadAgendaComments,
  loadCouncilMembers,
  createAgendaComment,
  updateAgendaComment,
  deleteAgendaComment,
  markAgendaDiscussionRead,
};