import { federationReconcileActionResultSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationInitiateReconciliation'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'FederationInitiateReconciliationInput!') }, federationReconcileActionResultSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['FederationInitiateReconciliationInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
