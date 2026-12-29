import { sberpollUnmatchedTransactionSelector } from '../../selectors/sberpoll'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'sberpollResolveUnmatchedTransaction'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'SberpollResolveUnmatchedInput!') }, sberpollUnmatchedTransactionSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['SberpollResolveUnmatchedInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
