import { type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'getAgendaUnvotedCount'

/**
 * Количество вопросов повестки совета, по которым текущий член совета ещё не голосовал.
 */
export const query = Selector('Query')({
  [name]: true,
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
