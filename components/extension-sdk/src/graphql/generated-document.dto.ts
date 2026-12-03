// Типы полей GraphQL указаны явными thunk'ами: пакеты платформы собирают без
// `design:type`, и поле без thunk'а осталось бы без типа.
import { Directive, Field, ObjectType } from '@nestjs/graphql';
import { IsObject, IsString } from 'class-validator';
import { GraphQLJSON } from 'graphql-type-json';

/**
 * Поля сгенерированного документа. Совпадают с `IGeneratedDocument` пакета
 * `@coopenomics/docs-templates`, у которого `binary` передаётся строкой base64;
 * совпадение сверяет `extension-kit` (`generated-document.contract.ts`).
 */
export interface GeneratedDocumentFields {
  full_title: string;
  html: string;
  hash: string;
  meta: any;
  binary: string;
}

/** Сгенерированный документ: текст, хэш и метаданные до подписи. */
@ObjectType('GeneratedDocument')
@Directive('@shareable')
export class GeneratedDocumentDTO implements GeneratedDocumentFields {
  @Field(() => String, { description: 'Полное название документа' })
  @IsString()
  full_title!: string;

  @Field(() => String, { description: 'HTML содержимое документа' })
  @IsString()
  html!: string;

  @Field(() => String, { description: 'Хэш документа' })
  @IsString()
  hash!: string;

  @Field(() => GraphQLJSON, { description: 'Метаданные документа' })
  meta!: any;

  @Field(() => String, { description: 'Бинарное содержимое документа (base64)' })
  @IsObject()
  binary!: string;

  constructor(data?: GeneratedDocumentFields) {
    if (data) {
      this.full_title = data.full_title;
      this.html = data.html;
      this.hash = data.hash;
      this.meta = data.meta;
      this.binary = data.binary;
    }
  }
}
