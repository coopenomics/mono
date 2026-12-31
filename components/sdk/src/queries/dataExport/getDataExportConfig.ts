import { dataExportConfigSelector } from '../../selectors/dataExport'
import { type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'dataExportConfig'

export const query = Selector('Query')({
  [name]: dataExportConfigSelector,
})

export interface IInput {
  [key: string]: unknown
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
