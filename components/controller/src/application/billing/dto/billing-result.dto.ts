import { Field, ObjectType } from '@nestjs/graphql';

/**
 * Результат мутации `billingConvert`.
 *
 * `transactionId` — id транзакции в чейне для трассировки.
 * `paymentHash` оставлен для совместимости схемы; для конвертации не заполняется.
 */
@ObjectType('BillingResult')
export class BillingResultDTO {
  @Field(() => String)
  transactionId!: string;

  @Field(() => String, { nullable: true })
  paymentHash?: string;
}
