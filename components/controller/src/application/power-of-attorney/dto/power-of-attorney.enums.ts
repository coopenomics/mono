import { registerEnumType } from '@nestjs/graphql';

/** Тип доверенности кооператива. */
export enum PowerOfAttorneyType {
  /** Председателю кооперативного участка. */
  BRANCH_TRUSTEE = 'branch_trustee',
  /** Доверенному лицу кооперативного участка. */
  BRANCH_TRUSTED = 'branch_trusted',
}

/** Состояние доверенности на сегодня. */
export enum PowerOfAttorneyStatus {
  /** Подписана держателем, ждёт встречной подписи. */
  PENDING = 'pending',
  /** Подписана обеими сторонами, срок не истёк. */
  ACTIVE = 'active',
  /** Срок истёк. */
  EXPIRED = 'expired',
  /** Встречную подпись не поставили. */
  DECLINED = 'declined',
}

registerEnumType(PowerOfAttorneyType, { name: 'PowerOfAttorneyType', description: 'Тип доверенности кооператива' });
registerEnumType(PowerOfAttorneyStatus, { name: 'PowerOfAttorneyStatus', description: 'Состояние доверенности' });
