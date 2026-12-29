import { sberpollStatusSelector } from '../../selectors/sberpoll'
import { type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'sberpollStatus'

export const query = Selector('Query')({
  [name]: sberpollStatusSelector,
})

export interface IInput {
  [key: string]: unknown
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
