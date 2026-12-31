import { federationDiscoveryResultSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationDiscoverPeer'

export const query = Selector('Query')({
  [name]: [{ data: $('data', 'FederationDiscoverPeerInput!') }, federationDiscoveryResultSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['FederationDiscoverPeerInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
