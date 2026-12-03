import { Field, InputType } from '@nestjs/graphql';

/** Параметры формирования документа. */
@InputType('GenerateDocumentOptionsInput')
export class GenerateDocumentOptionsInputDTO {
  @Field(() => Boolean, { nullable: true, description: 'Пропустить сохранение' })
  skip_save?: boolean;

  @Field(() => String, { nullable: true, description: 'Язык документа' })
  lang?: string;
}
