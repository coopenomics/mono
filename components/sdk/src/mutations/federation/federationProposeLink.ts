import { federationActionResultSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationProposeLink'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'FederationProposeLinkInput!') }, federationActionResultSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['FederationProposeLinkInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
