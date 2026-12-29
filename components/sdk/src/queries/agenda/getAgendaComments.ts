import { rawAgendaCommentSelector } from '../../selectors/agenda/agendaCommentSelector'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'getAgendaComments'

export const query = Selector('Query')({
  [name]: [
    {
      decision_id: $('decision_id', 'Int!'),
      options: $('options', 'PaginationInput'),
    },
    {
      items: rawAgendaCommentSelector,
      totalCount: true,
      totalPages: true,
      currentPage: true,
    },
  ],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  decision_id: number
  options?: ModelTypes['PaginationInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
