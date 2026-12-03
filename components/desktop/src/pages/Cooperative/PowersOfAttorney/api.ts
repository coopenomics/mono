import { client } from 'src/shared/api/client';
import { Queries } from '@coopenomics/sdk';

export type IPowersOfAttorneyInput = Queries.PowersOfAttorney.GetPowersOfAttorney.IInput;
export type IPowersOfAttorneyPage = Queries.PowersOfAttorney.GetPowersOfAttorney.IOutput[typeof Queries.PowersOfAttorney.GetPowersOfAttorney.name];
export type IPowerOfAttorney = IPowersOfAttorneyPage['items'][number];

/** Реестр доверенностей кооператива — вкладка реестра документов совета. */
export async function loadPowersOfAttorney(input: IPowersOfAttorneyInput): Promise<IPowersOfAttorneyPage> {
  const { [Queries.PowersOfAttorney.GetPowersOfAttorney.name]: result } = await client.Query(Queries.PowersOfAttorney.GetPowersOfAttorney.query, {
    variables: input,
  });
  return result;
}

/** Таблица реестра доверенностей в ленте изменений ядра. */
export const POWERS_OF_ATTORNEY_LIVE_TABLES = [{ code: 'core', table: 'powers_of_attorney' }];
