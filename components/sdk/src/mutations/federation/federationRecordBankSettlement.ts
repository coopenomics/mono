import { federationReconcileActionResultSelector } from '../../selectors/federation'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'federationRecordBankSettlement'

export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'FederationRecordSettlementInput!') }, federationReconcileActionResultSelector],
})

export interface IInput {
  [key: string]: unknown
  data: ModelTypes['FederationRecordSettlementInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
