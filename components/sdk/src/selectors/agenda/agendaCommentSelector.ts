import type { MakeAllFieldsRequired } from '../../utils/MakeAllFieldsRequired'
import { type ModelTypes, Selector, type ValueTypes } from '../../zeus/index'

export const rawAgendaCommentSelector = {
  author_name: true,
  author_role: true,
  author_username: true,
  body: true,
  created_at: true,
  decision_id: true,
  edited_at: true,
  id: true,
  mentions: true,
}

const _validate: MakeAllFieldsRequired<ValueTypes['AgendaComment']> = rawAgendaCommentSelector

export type agendaCommentModel = ModelTypes['AgendaComment']
export const agendaCommentSelector = Selector('AgendaComment')(rawAgendaCommentSelector)
