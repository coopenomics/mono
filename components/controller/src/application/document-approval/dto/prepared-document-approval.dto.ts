import { Field, ObjectType } from '@nestjs/graphql';
import { GeneratedDocumentDTO } from '@coopenomics/extension-kit';

/**
 * Подготовленный к подписанию документ проекта решения об утверждении
 * редакции: проект уже заведён в фабрике, документ сгенерирован и сохранён.
 * Председатель подписывает его своим ключом и отправляет в
 * `proposeDocumentApproval` вместе с `project_id`.
 */
@ObjectType('PreparedDocumentApproval')
export class PreparedDocumentApprovalDTO {
  @Field(() => String, {
    nullable: true,
    description: 'Идентификатор проекта решения; пусто, если редакция уже стоит в повестке',
  })
  project_id!: string | null;

  @Field(() => GeneratedDocumentDTO, {
    nullable: true,
    description: 'Сгенерированный документ проекта решения для подписи председателем',
  })
  document!: GeneratedDocumentDTO | null;

  @Field(() => Boolean, { description: 'Редакция уже в повестке — подписывать и публиковать нечего' })
  already_pending!: boolean;
}
