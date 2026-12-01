import type { MakeAllFieldsRequired } from '../../utils/MakeAllFieldsRequired'
import { type ModelTypes, Selector, type ValueTypes } from '../../zeus/index'

/** О приложении каталога: страница, шаги после установки и издатель (487-42). */
const rawCatalogAppAboutSelector = {
  packageId: true,
  version: true,
  title: true,
  description: true,
  catalogMd: true,
  installMd: true,
  publisher: true,
}

const _validate: MakeAllFieldsRequired<ValueTypes['CatalogAppAbout']> = rawCatalogAppAboutSelector
export type catalogAppAboutModel = ModelTypes['CatalogAppAbout']

export const catalogAppAboutSelector = Selector('CatalogAppAbout')(rawCatalogAppAboutSelector)
export { rawCatalogAppAboutSelector }
