import type { MakeAllFieldsRequired } from '../../utils/MakeAllFieldsRequired'
import { type ModelTypes, Selector, type ValueTypes } from '../../zeus/index'

export const rawCouncilMemberSelector = {
  display_name: true,
  role: true,
  username: true,
}

const _validate: MakeAllFieldsRequired<ValueTypes['CouncilMember']> = rawCouncilMemberSelector

export type councilMemberModel = ModelTypes['CouncilMember']
export const councilMemberSelector = Selector('CouncilMember')(rawCouncilMemberSelector)
