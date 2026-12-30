import { Field, Int, ObjectType } from '@nestjs/graphql';
import { CouncilMemberRole } from './council-member.dto';

@ObjectType('AgendaComment', {
  description: 'Сообщение в обсуждении вопроса повестки совета',
})
export class AgendaCommentDTO {
  @Field(() => String, { description: 'Идентификатор сообщения' })
  id!: string;

  @Field(() => Int, { description: 'Номер решения совета' })
  decision_id!: number;

  @Field(() => String, { description: 'Имя аккаунта автора сообщения' })
  author_username!: string;

  @Field(() => String, { description: 'Отображаемое имя автора сообщения' })
  author_name!: string;

  @Field(() => CouncilMemberRole, { description: 'Роль автора в совете кооператива' })
  author_role!: CouncilMemberRole;

  @Field(() => String, { description: 'Текст сообщения' })
  body!: string;

  @Field(() => [String], { description: 'Имена аккаунтов упомянутых членов совета' })
  mentions!: string[];

  @Field(() => Date, { description: 'Дата и время отправки сообщения' })
  created_at!: Date;

  @Field(() => Date, { nullable: true, description: 'Дата и время последнего редактирования сообщения' })
  edited_at?: Date | null;

  constructor(data: {
    id: string;
    decision_id: number;
    author_username: string;
    author_name: string;
    author_role: CouncilMemberRole;
    body: string;
    mentions: string[];
    created_at: Date;
    edited_at?: Date | null;
  }) {
    this.id = data.id;
    this.decision_id = data.decision_id;
    this.author_username = data.author_username;
    this.author_name = data.author_name;
    this.author_role = data.author_role;
    this.body = data.body;
    this.mentions = data.mentions;
    this.created_at = data.created_at;
    this.edited_at = data.edited_at ?? null;
  }
}
