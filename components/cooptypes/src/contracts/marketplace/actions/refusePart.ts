import * as Permissions from '../../../common/permissions'
import type * as Marketplace from '../../../interfaces/marketplace'
import { Actors } from '../../../common'

/**
 * Оператор участка выдачи фиксирует отказ заказчика от части заказа до начала выдачи (п. 4.4.5 Положения ЦПП): заказ уменьшается на отказанное количество, по отказанной части удерживается 50 % стоимости и обеспечительной части; по заказу из остатка кооператива — без удержания.
 */
export const authorizations = [{ permissions: [Permissions.active], actor: Actors._username }] as const

export const actionName = 'refusepart'

/**
 * @interface
 */
export type IRefusePart = Marketplace.IRefusePart
