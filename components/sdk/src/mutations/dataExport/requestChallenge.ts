import { dataExportChallengeSelector } from '../../selectors/dataExport'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'requestDataExportChallenge'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'RequestDataExportChallengeInput!') }, dataExportChallengeSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['RequestDataExportChallengeInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
