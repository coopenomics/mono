import { dataExportJobSelector } from '../../selectors/dataExport'
import { $, type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'deleteDataExportJob'

export const mutation = Selector('Mutation')({
  [name]: [{ jobId: $('jobId', 'String!') }, dataExportJobSelector],
})

export interface IInput {
  [key: string]: unknown
  jobId: string
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
