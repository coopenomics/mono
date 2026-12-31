import { ObjectType, Field } from '@nestjs/graphql';
import { GraphQLJSON } from 'graphql-type-json';
import type { PaymentConfirmationDomainInterface } from '~/domain/gateway/interfaces/payment-domain.interface';

@ObjectType('PaymentConfirmation', {
  description: 'Универсальная ссылка на внешнее подтверждение платежа приложением каталога',
})
export class PaymentConfirmationDTO implements PaymentConfirmationDomainInterface {
  @Field(() => String, { description: 'Имя рабочего стола приложения каталога' })
  app!: string;

  @Field(() => String, { description: 'Название источника подтверждения для отображения в интерфейсе' })
  label!: string;

  @Field(() => String, { description: 'Внешний идентификатор банковской или платёжной операции' })
  operation_id!: string;

  @Field(() => String, { description: 'Имя страницы приложения для перехода к операции' })
  page!: string;

  @Field(() => GraphQLJSON, { nullable: true, description: 'Параметры строки запроса при переходе к операции' })
  query?: Record<string, string>;

  @Field(() => String, { nullable: true, description: 'Время подтверждения платежа в формате ISO' })
  confirmed_at?: string;
}
