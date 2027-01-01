import { Field, InputType, Int } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsInt, IsOptional, IsString, ValidateNested } from 'class-validator';
import { ProjectFreeDecisionSignedDocumentInputDTO } from '../../document/documents-dto/project-free-decision-document.dto';

@InputType('ProposeDocumentApprovalInput')
export class ProposeDocumentApprovalInputDTO {
  @Field(() => String, { description: 'Имя аккаунта кооператива' })
  @IsString()
  coopname!: string;

  @Field(() => [Int], { description: 'Документы, выносимые на совет одним решением: один документ или пакет одного приложения' })
  @IsArray()
  @ArrayMinSize(1)
  @IsInt({ each: true })
  registry_ids!: number[];

  @Field(() => String, { nullable: true, description: 'Заголовок вопроса повестки; по умолчанию собирается из названий документов' })
  @IsOptional()
  @IsString()
  title?: string;

  @Field(() => String, {
    nullable: true,
    description: 'Идентификатор проекта решения из prepareDocumentApproval; обязателен для публикации',
  })
  @IsOptional()
  @IsString()
  project_id?: string;

  @Field(() => ProjectFreeDecisionSignedDocumentInputDTO, {
    nullable: true,
    description: 'Документ проекта решения, подписанный ключом председателя; обязателен для публикации',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ProjectFreeDecisionSignedDocumentInputDTO)
  document?: ProjectFreeDecisionSignedDocumentInputDTO;
}
