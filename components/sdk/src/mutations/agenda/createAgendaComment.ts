import { rawAgendaCommentSelector } from '../../selectors/agenda/agendaCommentSelector'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'createAgendaComment'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'CreateAgendaCommentInput!') }, rawAgendaCommentSelector],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  data: ModelTypes['CreateAgendaCommentInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
