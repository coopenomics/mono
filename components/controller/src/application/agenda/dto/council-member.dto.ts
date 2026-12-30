import { Field, ObjectType, registerEnumType } from '@nestjs/graphql';

export enum CouncilMemberRole {
  CHAIRMAN = 'chairman',
  MEMBER = 'member',
}

registerEnumType(CouncilMemberRole, {
  name: 'CouncilMemberRole',
  description: 'Роль члена совета кооператива',
});

@ObjectType('CouncilMember', {
  description: 'Член совета кооператива',
})
export class CouncilMemberDTO {
  @Field(() => String, { description: 'Имя аккаунта члена совета' })
  username!: string;

  @Field(() => String, { description: 'Отображаемое имя члена совета' })
  display_name!: string;

  @Field(() => CouncilMemberRole, { description: 'Роль в совете кооператива' })
  role!: CouncilMemberRole;

  constructor(data: { username: string; display_name: string; role: CouncilMemberRole }) {
    this.username = data.username;
    this.display_name = data.display_name;
    this.role = data.role;
  }
}
