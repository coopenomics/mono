import { Field, InputType, Int, IntersectionType, OmitType } from '@nestjs/graphql';
import { IsNotEmpty, IsNumber, IsString } from 'class-validator';
import { Registry } from '@coopenomics/docs-templates';
import { GenerateMetaDocumentInputDTO, type ExcludeCommonProps } from '@coopenomics/extension-kit';

/**
 * Решение совета об учреждении кооперативного участка (шаблон 325). Совет
 * собирает его при голосовании по повестке `branchdec`; заявление собрания
 * пайщиков участка готовит приложение «Кооперативный участок». Перенесено из
 * расширения `trustee` один к одному (03.12.2026, 487-43): повестку совета
 * ведёт ядро, приложение каталога ядро не зовёт.
 */
type action = Registry.BranchEstablishmentSovietDecision.Action;

@InputType('BaseBranchEstablishmentDecisionMetaDocumentInput')
class BaseBranchEstablishmentDecisionMetaDocumentInputDTO implements ExcludeCommonProps<action> {
  @Field(() => Int, { description: 'Идентификатор решения совета' })
  @IsNumber()
  decision_id!: number;

  @Field(() => String, { description: 'Наименование кооперативного участка' })
  @IsString()
  @IsNotEmpty()
  branch_name!: string;

  @Field(() => String, { description: 'Адрес привязки кооперативного участка' })
  @IsString()
  @IsNotEmpty()
  address!: string;

  @Field(() => String, { description: 'Имя аккаунта (username) избранного председателя кооперативного участка' })
  @IsString()
  @IsNotEmpty()
  chairman!: string;
}

@InputType('BranchEstablishmentDecisionGenerateDocumentInput')
export class BranchEstablishmentDecisionGenerateDocumentInputDTO
  extends IntersectionType(
    BaseBranchEstablishmentDecisionMetaDocumentInputDTO,
    OmitType(GenerateMetaDocumentInputDTO, ['registry_id'] as const)
  )
  implements action
{
  registry_id!: number;
}
