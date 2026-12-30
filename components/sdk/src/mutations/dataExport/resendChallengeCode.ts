import { dataExportChallengeSelector } from '../../selectors/dataExport'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'resendDataExportChallengeCode'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'ResendDataExportChallengeInput!') }, dataExportChallengeSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['ResendDataExportChallengeInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
