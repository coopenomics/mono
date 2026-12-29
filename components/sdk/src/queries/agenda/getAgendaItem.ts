import { agendaSelector } from '../../selectors/agenda/agendaSelector'
import { $, type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'getAgendaItem'

/**
 * Получить один вопрос повестки совета по номеру решения.
 */
export const query = Selector('Query')({
  [name]: [{ decision_id: $('decision_id', 'Int!') }, agendaSelector],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  decision_id: number
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
