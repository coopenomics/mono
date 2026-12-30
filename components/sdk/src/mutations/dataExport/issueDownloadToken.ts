import { dataExportDownloadTokenSelector } from '../../selectors/dataExport'
import { $, type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'issueDataExportDownloadToken'

export const mutation = Selector('Mutation')({
  [name]: [{ jobId: $('jobId', 'String!') }, dataExportDownloadTokenSelector],
})

export interface IInput {
  [key: string]: unknown
  jobId: string
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
