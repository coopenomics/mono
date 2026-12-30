import { $, type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'markAgendaDiscussionRead'

export const mutation = Selector('Mutation')({
  [name]: [{ decision_id: $('decision_id', 'Int!') }, true],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  decision_id: number
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
