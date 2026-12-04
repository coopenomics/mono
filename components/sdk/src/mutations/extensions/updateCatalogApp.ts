import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'updateCatalogApp'

/** Обновить приложение каталога сейчас: узел сверяет версию с каталогом и устанавливает новую. */
export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'UpdateCatalogAppInput!') }, true],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  data: ModelTypes['UpdateCatalogAppInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
