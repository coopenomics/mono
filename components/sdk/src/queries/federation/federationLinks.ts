import { paginatedFederationLinksSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationLinks'

export const query = Selector('Query')({
  [name]: [
    {
      filter: $('filter', 'FederationLinksFilterInput'),
      options: $('options', 'PaginationInput'),
    },
    paginatedFederationLinksSelector,
  ],
})

export interface IInput {
  [key: string]: unknown
  filter?: ModelTypes['FederationLinksFilterInput']
  options?: ModelTypes['PaginationInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
