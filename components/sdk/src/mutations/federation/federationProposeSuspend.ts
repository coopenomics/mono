import { federationActionResultSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationProposeSuspend'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'FederationGovernanceProposalInput!') }, federationActionResultSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['FederationGovernanceProposalInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
