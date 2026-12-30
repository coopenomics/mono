import { rawAgendaCommentSelector } from '../../selectors/agenda/agendaCommentSelector'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'updateAgendaComment'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'UpdateAgendaCommentInput!') }, rawAgendaCommentSelector],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  data: ModelTypes['UpdateAgendaCommentInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
