import { catalogAppSettingsSelector } from '../../selectors/extensions/catalogAppSettingsSelector'
import { $, type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'catalogAppSettings'

/**
 * Настройки приложения каталога для страницы приложения: форма, значения и
 * завершена ли установка. Пусто — настроек у приложения нет либо оно не
 * установлено или выключено.
 */
export const query = Selector('Query')({
  [name]: [{ packageId: $('packageId', 'String!') }, catalogAppSettingsSelector],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  packageId: string
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
