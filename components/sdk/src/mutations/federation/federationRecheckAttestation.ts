import { federationActionResultSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationRecheckAttestation'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'FederationEdgeKeyInput!') }, federationActionResultSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['FederationEdgeKeyInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
