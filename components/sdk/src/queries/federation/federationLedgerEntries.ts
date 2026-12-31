import { paginatedFederationLedgerEntriesSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationLedgerEntries'

export const query = Selector('Query')({
  [name]: [
    {
      filter: $('filter', 'FederationLedgerEntriesFilterInput!'),
      options: $('options', 'PaginationInput'),
    },
    paginatedFederationLedgerEntriesSelector,
  ],
})

export interface IInput {
  [key: string]: unknown
  filter: ModelTypes['FederationLedgerEntriesFilterInput']
  options?: ModelTypes['PaginationInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
