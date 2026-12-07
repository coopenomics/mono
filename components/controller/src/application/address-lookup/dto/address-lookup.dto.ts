import { Field, InputType, ObjectType } from '@nestjs/graphql';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { validationMessage } from '@coopenomics/extension-kit';

@InputType('SuggestAddressInput', { description: 'Начало адреса для подсказок из государственного адресного реестра' })
export class SuggestAddressInputDTO {
  @Field(() => String, { description: 'Страна, чей адресный реестр спрашивается' })
  @IsNotEmpty({ message: validationMessage('registration.addressLookup.countryRequired') })
  country!: string;

  @Field(() => String, { description: 'Начало адреса, введённое пайщиком' })
  @IsString({ message: validationMessage('registration.addressLookup.queryRequired') })
  @MaxLength(300, { message: validationMessage('registration.addressLookup.queryTooLong') })
  query!: string;
}

@ObjectType('AddressSuggestion', { description: 'Адрес из государственного адресного реестра' })
export class AddressSuggestionDTO {
  @Field(() => String, { description: 'Полный адрес одной строкой — так он попадает в документы' })
  value!: string;

  @Field(() => String, { description: 'Код адреса в государственном реестре (для России — код ФИАС)' })
  id!: string;
}
