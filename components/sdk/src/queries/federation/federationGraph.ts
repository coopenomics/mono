import { federationGraphSelector } from '../../selectors/federation'
import { type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'federationGraph'

export const query = Selector('Query')({
  [name]: federationGraphSelector,
})

export interface IInput {
  [key: string]: unknown
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
