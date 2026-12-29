import { rawPermissionIndexStatusSelector } from '../../selectors/documents/permissionIndexStatusSelector'
import type { GraphQLTypes, InputType } from '../../zeus/index'
import { Selector } from '../../zeus/index'

export const name = 'getPermissionIndexStatus'

/**
 * Состояние синхронизации локального индекса истории ключей аккаунтов кооператива.
 */
export const query = Selector('Query')({
  [name]: rawPermissionIndexStatusSelector,
})

export type IInput = Record<string, never>

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
