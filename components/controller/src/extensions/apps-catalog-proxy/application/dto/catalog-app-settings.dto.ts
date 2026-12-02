import { Field, InputType, ObjectType } from '@nestjs/graphql';
import { IsObject, IsString, Matches } from 'class-validator';
import { GraphQLJSON } from 'graphql-type-json';
import type { AppSettingsSchema } from '@coopenomics/innercoop';

const PACKAGE_ID_RE = /^@[a-z0-9-]+\/[a-z0-9-]+$/;

@ObjectType('CatalogAppSettings', {
  description: 'Настройки приложения каталога: форма, текущие значения и завершена ли установка',
})
export class CatalogAppSettingsDTO {
  @Field(() => GraphQLJSON, {
    description: 'Описание формы — та же схема, что у настроек встроенных приложений: поля, подписи, обязательные поля',
  })
  schema!: AppSettingsSchema;

  @Field(() => GraphQLJSON, {
    description: 'Текущие значения; заданный секрет показывается признаком «задано», без значения',
  })
  values!: Record<string, unknown>;

  @Field(() => Boolean, {
    description: 'Обязательные настройки заполнены: приложение работает, установка завершена',
  })
  configured!: boolean;
}

@InputType('SaveCatalogAppSettingsInput')
export class SaveCatalogAppSettingsInputDTO {
  @Field(() => String, { description: 'Пакет каталога, например @voskhod/dadata' })
  @IsString()
  @Matches(PACKAGE_ID_RE)
  packageId!: string;

  @Field(() => GraphQLJSON, {
    description: 'Значения формы; пустое значение стирает поле, признак «задано» оставляет прежний секрет',
  })
  @IsObject()
  values!: Record<string, unknown>;
}
