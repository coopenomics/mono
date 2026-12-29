import { client } from 'src/shared/api/client';
import { Queries } from '@coopenomics/sdk';
import type { IAgenda, IGetAgendaInput } from '../model';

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

export const api = {
  loadAgenda,
  loadAgendaItem,
  loadAgendaUnvotedCount,
};