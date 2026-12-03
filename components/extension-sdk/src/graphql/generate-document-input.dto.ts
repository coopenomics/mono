import { InputType, OmitType } from '@nestjs/graphql';
import { GenerateMetaDocumentInputDTO } from './generate-meta-document-input.dto';

/**
 * То же, что `GenerateMetaDocumentInputDTO`, но реестр обязателен на уровне
 * типов TypeScript.
 *
 * `registry_id` намеренно без `@Field`: в схеме у `GenerateDocumentInput` этого
 * поля нет — реестр проставляет сервер по вызванной мутации, а не клиент.
 * Поле `@Field` завело бы новое обязательное поле во входном типе и сломало
 * бы всех клиентов.
 */
@InputType('GenerateDocumentInput')
export class GenerateDocumentInputDTO extends OmitType(GenerateMetaDocumentInputDTO, ['registry_id'] as const) {
  registry_id!: number;

  constructor() {
    super();
  }
}
