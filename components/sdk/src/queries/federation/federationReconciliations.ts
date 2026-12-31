import { paginatedFederationReconciliationsSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationReconciliations'

export const query = Selector('Query')({
  [name]: [
    {
      filter: $('filter', 'FederationReconciliationFilterInput!'),
      options: $('options', 'PaginationInput'),
    },
    paginatedFederationReconciliationsSelector,
  ],
})

export interface IInput {
  [key: string]: unknown
  filter: ModelTypes['FederationReconciliationFilterInput']
  options?: ModelTypes['PaginationInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
