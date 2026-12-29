import { councilMemberSelector } from '../../selectors/agenda/councilMemberSelector'
import { type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'getCouncilMembers'

export const query = Selector('Query')({
  [name]: councilMemberSelector,
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
