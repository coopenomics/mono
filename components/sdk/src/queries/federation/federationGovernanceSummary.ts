import { federationGovernanceSummarySelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationGovernanceSummary'

export const query = Selector('Query')({
  [name]: [{ data: $('data', 'FederationEdgeKeyInput!') }, federationGovernanceSummarySelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['FederationEdgeKeyInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
