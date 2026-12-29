import { sberpollTestConnectionResultSelector } from '../../selectors/sberpoll'
import { type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'sberpollTestConnection'

export const mutation = Selector('Mutation')({
  [name]: sberpollTestConnectionResultSelector,
})

export interface IInput {
  [key: string]: unknown
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
