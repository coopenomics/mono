import { client } from 'src/shared/api/client';
import { Mutations } from '@coopenomics/sdk';
import { useSystemStore } from 'src/entities/System/model';

export type IGenerateEstablishmentDecisionData = Mutations.Branches.GenerateBranchEstablishmentDecision.IInput['data'];
export type IGenerateEstablishmentDecisionResult =
  Mutations.Branches.GenerateBranchEstablishmentDecision.IOutput[typeof Mutations.Branches.GenerateBranchEstablishmentDecision.name];

export function useGenerateEstablishmentDecision() {
  const { info } = useSystemStore();

  /** Генерирует решение совета об учреждении кооперативного участка */
  async function generateEstablishmentDecision(
    data: Omit<IGenerateEstablishmentDecisionData, 'coopname'>,
  ): Promise<IGenerateEstablishmentDecisionResult> {
    const { [Mutations.Branches.GenerateBranchEstablishmentDecision.name]: result } = await client.Mutation(
      Mutations.Branches.GenerateBranchEstablishmentDecision.mutation,
      {
        variables: {
          data: {
            coopname: info.coopname,
            ...data,
          },
          options: {
            lang: 'ru',
          },
        },
      },
    );

    return result;
  }

  return {
    generateEstablishmentDecision,
  };
}
