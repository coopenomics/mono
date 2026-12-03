import type { MakeAllFieldsRequired } from '../../utils/MakeAllFieldsRequired'
import { paginationSelector } from '../../utils/paginationSelector'
import { type ModelTypes, Selector, type ValueTypes } from '../../zeus/index'
import { rawDocumentAggregateSelector } from '../documents/documentAggregateSelector'

// Доверенность кооператива — реестр ядра
export const rawPowerOfAttorneySelector = {
  number: true,
  type: true,
  holder: true,
  holder_name: true,
  braname: true,
  protocol_number: true,
  protocol_date: true,
  issued_at: true,
  valid_until: true,
  status: true,
  renewal_due: true,
  signed_at: true,
  resolved_at: true,
  document: rawDocumentAggregateSelector,
}

const _validatePowerOfAttorney: MakeAllFieldsRequired<ValueTypes['PowerOfAttorney']> = rawPowerOfAttorneySelector

export type powerOfAttorneyModel = ModelTypes['PowerOfAttorney']
export const powerOfAttorneySelector = Selector('PowerOfAttorney')(rawPowerOfAttorneySelector)

const rawPowersOfAttorneyPaginationSelector = { ...paginationSelector, items: rawPowerOfAttorneySelector }
const _validatePowersOfAttorneyPagination: MakeAllFieldsRequired<ValueTypes['PaginatedPowersOfAttorneyPaginationResult']>
  = rawPowersOfAttorneyPaginationSelector
export type powersOfAttorneyPaginationModel = ModelTypes['PaginatedPowersOfAttorneyPaginationResult']
export const powersOfAttorneyPaginationSelector = Selector('PaginatedPowersOfAttorneyPaginationResult')(
  rawPowersOfAttorneyPaginationSelector,
)
