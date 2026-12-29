import { paginatedSberpollUnmatchedSelector } from '../../selectors/sberpoll'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'sberpollUnmatchedTransactions'

export const query = Selector('Query')({
  [name]: [
    {
      filter: $('filter', 'SberpollUnmatchedFilterInput'),
      options: $('options', 'PaginationInput'),
    },
    paginatedSberpollUnmatchedSelector,
  ],
})

export interface IInput {
  [key: string]: unknown
  filter?: ModelTypes['SberpollUnmatchedFilterInput']
  options?: ModelTypes['PaginationInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
