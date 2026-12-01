import { catalogAppAboutSelector } from '../../selectors/extensions/catalogAppAboutSelector'
import { $, type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'appsCatalogPackageAbout'

/**
 * О приложении каталога: страница приложения (CATALOG.md), шаги после
 * установки (INSTALL.md) и издатель действующей версии. Подписка не требуется.
 */
export const query = Selector('Query')({
  [name]: [{ packageId: $('packageId', 'String!') }, catalogAppAboutSelector],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  packageId: string
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
