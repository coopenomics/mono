import { sberpollSyncResultSelector } from '../../selectors/sberpoll'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'sberpollTriggerSync'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'SberpollTriggerSyncInput') }, sberpollSyncResultSelector],
})

export interface IInput {
  [key: string]: unknown
  data?: ModelTypes['SberpollTriggerSyncInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
