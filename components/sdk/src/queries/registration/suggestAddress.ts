import { $, type GraphQLTypes, type InputType, Selector } from '../../zeus/index'

export const name = 'suggestAddress'

/**
 * Подсказки адреса из государственного адресного реестра: текст адреса и его
 * код в реестре. Пусто — подсказок нет, адрес вводится вручную.
 */
export const query = Selector('Query')({
  [name]: [
    {
      data: $('data', 'SuggestAddressInput!'),
    },
    { value: true, id: true },
  ],
})

export interface IInput {
  /**
   * @private
   */
  [key: string]: unknown

  data: GraphQLTypes['SuggestAddressInput']
}

export type IOutput = InputType<GraphQLTypes['Query'], typeof query>
