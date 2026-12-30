import { dataExportJobSelector } from '../../selectors/dataExport'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'confirmDataExport'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'ConfirmDataExportInput!') }, dataExportJobSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['ConfirmDataExportInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
