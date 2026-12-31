import { federationReconcileActionResultSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationFinalizeReconciliation'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'FederationFinalizeReconciliationInput!') }, federationReconcileActionResultSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['FederationFinalizeReconciliationInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
