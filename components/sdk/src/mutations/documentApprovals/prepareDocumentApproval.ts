import { rawGeneratedDocumentSelector } from '../../selectors/documents/documentAggregateSelector'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'prepareDocumentApproval'

/** Подготовить проект решения об утверждении редакции документа для подписи председателем. */
export const mutation = Selector('Mutation')({
  [name]: [
    { data: $('data', 'ProposeDocumentApprovalInput!') },
    {
      project_id: true,
      already_pending: true,
      document: rawGeneratedDocumentSelector,
    },
  ],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  data: ModelTypes['ProposeDocumentApprovalInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
