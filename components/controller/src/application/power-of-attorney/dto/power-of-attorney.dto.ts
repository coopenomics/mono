import { Field, InputType, Int, ObjectType } from '@nestjs/graphql';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { DocumentAggregateDTO } from '@coopenomics/extension-kit';
import { PowerOfAttorneyStatus, PowerOfAttorneyType } from './power-of-attorney.enums';

@ObjectType('PowerOfAttorney', { description: 'Доверенность кооператива' })
export class PowerOfAttorneyDTO {
  @Field(() => Int, { description: 'Номер доверенности — сквозной в кооперативе' })
  number!: number;

  @Field(() => PowerOfAttorneyType, { description: 'Тип доверенности' })
  type!: PowerOfAttorneyType;

  @Field(() => String, { description: 'Доверенное лицо — имя аккаунта' })
  holder!: string;

  @Field(() => String, { description: 'Доверенное лицо — ФИО' })
  holder_name!: string;

  @Field(() => String, { description: 'Кооперативный участок' })
  braname!: string;

  @Field(() => String, { description: 'Номер протокола совета — основание доверенности' })
  protocol_number!: string;

  @Field(() => String, { description: 'Дата протокола совета, ДД.ММ.ГГГГ' })
  protocol_date!: string;

  @Field(() => String, { description: 'Дата выдачи, ГГГГ-ММ-ДД' })
  issued_at!: string;

  @Field(() => String, { description: 'Последний день срока, ГГГГ-ММ-ДД' })
  valid_until!: string;

  @Field(() => PowerOfAttorneyStatus, { description: 'Состояние на сегодня' })
  status!: PowerOfAttorneyStatus;

  @Field(() => Boolean, { description: 'До конца срока тридцать дней или меньше — пора подписать новую' })
  renewal_due!: boolean;

  @Field(() => Date, { description: 'Когда доверенное лицо подписало доверенность' })
  signed_at!: Date;

  @Field(() => Date, { nullable: true, description: 'Когда поставлена встречная подпись или получен отказ' })
  resolved_at?: Date | null;

  @Field(() => DocumentAggregateDTO, { nullable: true, description: 'Документ доверенности с подписями' })
  document?: DocumentAggregateDTO | null;
}

@InputType('PowerOfAttorneyFilterInput', { description: 'Отбор реестра доверенностей' })
export class PowerOfAttorneyFilterInputDTO {
  @Field(() => String, { description: 'Имя аккаунта кооператива' })
  @IsString()
  @IsNotEmpty()
  coopname!: string;

  @Field(() => String, { nullable: true, description: 'Кооперативный участок' })
  @IsOptional()
  @IsString()
  braname?: string;

  @Field(() => String, { nullable: true, description: 'Доверенное лицо — имя аккаунта' })
  @IsOptional()
  @IsString()
  holder?: string;

  @Field(() => PowerOfAttorneyType, { nullable: true, description: 'Тип доверенности' })
  @IsOptional()
  @IsEnum(PowerOfAttorneyType)
  type?: PowerOfAttorneyType;
}
