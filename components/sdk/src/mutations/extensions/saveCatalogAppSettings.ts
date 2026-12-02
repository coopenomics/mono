import { catalogAppSettingsSelector } from '../../selectors/extensions/catalogAppSettingsSelector'
import { $, type GraphQLTypes, type InputType, type ModelTypes, Selector } from '../../zeus/index'

export const name = 'saveCatalogAppSettings'

/** Сохранить настройки приложения каталога; ответ — обновлённая форма. */
export const mutation = Selector('Mutation')({
  [name]: [{ data: $('data', 'SaveCatalogAppSettingsInput!') }, catalogAppSettingsSelector],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  data: ModelTypes['SaveCatalogAppSettingsInput']
}

export type IOutput = InputType<GraphQLTypes['Mutation'], typeof mutation>
