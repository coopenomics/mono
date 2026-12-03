import { registerEnumType } from '@nestjs/graphql';

/** Язык документа. Регистрация в схеме одна — в этом файле. */
export enum LangType {
  ru = 'ru',
}

registerEnumType(LangType, {
  name: 'LangType',
  description: 'Язык документа',
});
