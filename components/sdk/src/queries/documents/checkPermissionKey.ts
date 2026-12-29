import { rawCheckPermissionKeyResultSelector } from '../../selectors/documents/checkPermissionKeyResultSelector'
import type { GraphQLTypes, InputType, ModelTypes } from '../../zeus/index'
import { $, Selector } from '../../zeus/index'

export const name = 'checkPermissionKey'

/**
 * Проверка принадлежности публичного ключа аккаунту подписанта на момент подписания документа
 * по локальной истории ключей кооператива.
 */
export const query = Selector('Query')({
  [name]: [{ data: $('data', 'CheckPermissionKeyInput!') }, rawCheckPermissionKeyResultSelector],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  data: ModelTypes['CheckPermissionKeyInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
