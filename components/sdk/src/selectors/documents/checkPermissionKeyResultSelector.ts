import type { MakeAllFieldsRequired } from '../../utils/MakeAllFieldsRequired'
import type { ModelTypes, ValueTypes } from '../../zeus/index'
import { Selector } from '../../zeus/index'

export const rawCheckPermissionKeyResultSelector = {
  status: true,
  active: true,
  username: true,
  public_key: true,
  at: true,
  last_known_block: true,
  last_known_block_time: true,
  synced_to_block: true,
  synced_to_time: true,
}

const _validate: MakeAllFieldsRequired<ValueTypes['CheckPermissionKeyResult']> = rawCheckPermissionKeyResultSelector

export type CheckPermissionKeyResultModel = ModelTypes['CheckPermissionKeyResult']
export const checkPermissionKeyResultSelector = Selector('CheckPermissionKeyResult')(
  rawCheckPermissionKeyResultSelector,
)
