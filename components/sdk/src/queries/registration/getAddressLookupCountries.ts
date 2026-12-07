import { type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'getAddressLookupCountries'

/**
 * Страны, для которых анкета подсказывает и проверяет адрес по государственному реестру.
 */
export const query = Selector('Query')({
  [name]: true,
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
