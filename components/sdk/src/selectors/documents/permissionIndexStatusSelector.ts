import type { MakeAllFieldsRequired } from '../../utils/MakeAllFieldsRequired'
import type { ModelTypes, ValueTypes } from '../../zeus/index'
import { Selector } from '../../zeus/index'

export const rawPermissionIndexStatusSelector = {
  status: true,
  head_block: true,
  current_block: true,
  current_block_time: true,
  stream_lag: true,
  indexed_accounts_count: true,
  total_records_count: true,
}

const _validate: MakeAllFieldsRequired<ValueTypes['PermissionIndexStatus']> = rawPermissionIndexStatusSelector

export type PermissionIndexStatusModel = ModelTypes['PermissionIndexStatus']
export const permissionIndexStatusSelector = Selector('PermissionIndexStatus')(rawPermissionIndexStatusSelector)
