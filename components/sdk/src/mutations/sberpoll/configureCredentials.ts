import { sberpollStatusSelector } from '../../selectors/sberpoll'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'sberpollConfigureCredentials'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'SberpollConfigureCredentialsInput!') }, sberpollStatusSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['SberpollConfigureCredentialsInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
