import { sberpollStatusSelector } from '../../selectors/sberpoll'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'sberpollCompleteOAuth'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'SberpollCompleteOAuthInput!') }, sberpollStatusSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['SberpollCompleteOAuthInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
