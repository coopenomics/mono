import { powersOfAttorneyPaginationSelector } from '../../selectors'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'getPowersOfAttorney'

/**
 * Реестр доверенностей кооператива
 */
export const query = Selector('Query')({
  [name]: [
    { filter: $('filter', 'PowerOfAttorneyFilterInput!'), options: $('options', 'PaginationInput') },
    powersOfAttorneyPaginationSelector,
  ],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  filter: ModelTypes['PowerOfAttorneyFilterInput']
  options?: ModelTypes['PaginationInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
