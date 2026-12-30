import { paginatedDataExportJobsSelector } from '../../selectors/dataExport'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'dataExportJobs'

export const query = Selector('Query')({
  [name]: [
    {
      options: $('options', 'PaginationInput'),
    },
    paginatedDataExportJobsSelector,
  ],
})

export interface IInput {
  [key: string]: unknown
  options?: ModelTypes['PaginationInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
