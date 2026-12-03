import type { IGeneratedDocument } from '@coopenomics/docs-templates';
import type { GeneratedDocumentFields } from '@coopenomics/extension-sdk/graphql';

export type GeneratedDocumentDomainInterface = Omit<IGeneratedDocument, 'binary'> & {
  binary: string;
};

// Тип схемы объявлен в SDK, который от пакета шаблонов не зависит: совпадение
// полей с контрактом шаблонов проверяется здесь, при сборке типов каркаса.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _generatedDocumentFieldsMatch: Same<
  Pick<GeneratedDocumentDomainInterface, keyof GeneratedDocumentFields>,
  GeneratedDocumentFields
> = true;
void _generatedDocumentFieldsMatch;
