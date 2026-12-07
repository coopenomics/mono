import { Queries } from '@coopenomics/sdk';
import { client } from 'src/shared/api/client';

export type IAddressSuggestion = Queries.Registration.SuggestAddress.IOutput['suggestAddress'][number];

let countriesRequest: Promise<string[]> | null = null;

/**
 * Страны, для которых анкета подсказывает и проверяет адрес. Запрашиваются
 * один раз за открытие стола; сбой — подсказок нет, адрес вводится вручную.
 */
export function addressLookupCountries(): Promise<string[]> {
  countriesRequest ??= client
    .Query(Queries.Registration.GetAddressLookupCountries.query)
    .then((result) => result[Queries.Registration.GetAddressLookupCountries.name] ?? [])
    .catch((error: unknown) => {
      console.error('Не удалось узнать страны с подсказками адреса', error);
      countriesRequest = null;
      return [];
    });
  return countriesRequest;
}

/** Подсказки адреса; сбой сервера — пусто, поле остаётся свободным вводом. */
export async function suggestAddress(country: string, query: string): Promise<IAddressSuggestion[]> {
  try {
    const result = await client.Query(Queries.Registration.SuggestAddress.query, {
      variables: { data: { country, query } },
    });
    return result[Queries.Registration.SuggestAddress.name] ?? [];
  } catch (error) {
    console.error('Подсказки адреса не получены', error);
    return [];
  }
}
