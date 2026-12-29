import { Field, InputType, Int } from '@nestjs/graphql';
import { IsArray, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export const AGENDA_COMMENT_MAX_LENGTH = 4000;

@InputType('CreateAgendaCommentInput', {
  description: 'Данные для добавления сообщения в обсуждение вопроса повестки',
})
export class CreateAgendaCommentInputDTO {
  @Field(() => Int, { description: 'Номер решения совета' })
  @IsInt()
  @Min(1)
  decision_id!: number;

  @Field(() => String, { description: 'Текст сообщения' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(AGENDA_COMMENT_MAX_LENGTH)
  body!: string;

  @Field(() => [String], { nullable: true, description: 'Имена аккаунтов упомянутых членов совета' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mentions?: string[];
}

@InputType('UpdateAgendaCommentInput', {
  description: 'Данные для редактирования сообщения в обсуждении вопроса повестки',
})
export class UpdateAgendaCommentInputDTO {
  @Field(() => String, { description: 'Идентификатор сообщения' })
  @IsString()
  @IsNotEmpty()
  id!: string;

  @Field(() => String, { description: 'Обновлённый текст сообщения' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(AGENDA_COMMENT_MAX_LENGTH)
  body!: string;

  @Field(() => [String], { nullable: true, description: 'Имена аккаунтов упомянутых членов совета' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mentions?: string[];
}

@InputType('DeleteAgendaCommentInput', {
  description: 'Данные для удаления сообщения в обсуждении вопроса повестки',
})
export class DeleteAgendaCommentInputDTO {
  @Field(() => String, { description: 'Идентификатор сообщения' })
  @IsString()
  @IsNotEmpty()
  id!: string;
}
