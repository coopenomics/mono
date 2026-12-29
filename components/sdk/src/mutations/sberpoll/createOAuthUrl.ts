import { sberpollOAuthUrlSelector } from '../../selectors/sberpoll'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'sberpollCreateOAuthUrl'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'SberpollCreateOAuthUrlInput!') }, sberpollOAuthUrlSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['SberpollCreateOAuthUrlInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
