import type { MakeAllFieldsRequired } from '../../utils/MakeAllFieldsRequired'
import { type ModelTypes, Selector, type ValueTypes } from '../../zeus/index'

/** Настройки приложения каталога: форма, значения (секрет — признак «задано»), завершена ли установка. */
const rawCatalogAppSettingsSelector = {
  schema: true,
  values: true,
  configured: true,
}

const _validate: MakeAllFieldsRequired<ValueTypes['CatalogAppSettings']> = rawCatalogAppSettingsSelector

export type catalogAppSettingsModel = ModelTypes['CatalogAppSettings']
export const catalogAppSettingsSelector = Selector('CatalogAppSettings')(rawCatalogAppSettingsSelector)
