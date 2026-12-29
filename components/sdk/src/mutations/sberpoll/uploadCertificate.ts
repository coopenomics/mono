import { sberpollStatusSelector } from '../../selectors/sberpoll'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'sberpollUploadCertificate'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'SberpollUploadCertificateInput!') }, sberpollStatusSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['SberpollUploadCertificateInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
