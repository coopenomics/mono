import { Field, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import {
  PermissionIndexSyncStatus,
  PermissionKeyCheckStatus,
} from '~/domain/document-verifier/enums/permission-history.enum';
import type {
  ICheckPermissionKeyInput,
  ICheckPermissionKeyResult,
  IPermissionIndexStatus,
} from '~/domain/document-verifier/interfaces/permission-history.interface';

registerEnumType(PermissionKeyCheckStatus, {
  name: 'PermissionKeyCheckStatus',
  description: 'Итог проверки принадлежности публичного ключа аккаунту на момент подписания документа',
});

registerEnumType(PermissionIndexSyncStatus, {
  name: 'PermissionIndexSyncStatus',
  description: 'Состояние синхронизации локального индекса истории ключей кооператива',
});

@InputType('CheckPermissionKeyInput', {
  description: 'Параметры проверки принадлежности публичного ключа аккаунту на момент подписания документа',
})
export class CheckPermissionKeyInputDTO implements ICheckPermissionKeyInput {
  @Field(() => String, { description: 'Имя аккаунта подписанта' })
  @IsString()
  @IsNotEmpty()
  username!: string;

  @Field(() => String, { description: 'Публичный ключ, которым подписан документ' })
  @IsString()
  @IsNotEmpty()
  public_key!: string;

  @Field(() => String, { description: 'Момент подписания документа в формате ISO-8601 (UTC)' })
  @IsString()
  @IsNotEmpty()
  at!: string;

  @Field(() => String, {
    nullable: true,
    description: 'Имя разрешения аккаунта (по умолчанию active)',
  })
  @IsOptional()
  @IsString()
  permission_name?: string;
}

@ObjectType('CheckPermissionKeyResult', {
  description: 'Результат проверки принадлежности публичного ключа аккаунту на момент подписания документа',
})
export class CheckPermissionKeyResultDTO implements ICheckPermissionKeyResult {
  @Field(() => PermissionKeyCheckStatus, {
    description: 'Статус выполнения проверки по локальному индексу истории ключей',
  })
  status!: PermissionKeyCheckStatus;

  @Field(() => Boolean, {
    description: 'Признак того, что указанный публичный ключ был активен у аккаунта на момент подписания',
  })
  active!: boolean;

  @Field(() => String, { description: 'Имя аккаунта подписанта' })
  username!: string;

  @Field(() => String, { description: 'Проверяемый публичный ключ' })
  public_key!: string;

  @Field(() => String, { description: 'Проверяемый момент подписания документа (UTC ISO-8601)' })
  at!: string;

  @Field(() => Int, {
    nullable: true,
    description: 'Номер блока последнего известного состояния разрешения аккаунта не позже момента подписания',
  })
  last_known_block!: number | null;

  @Field(() => String, {
    nullable: true,
    description: 'Время последнего известного состояния разрешения аккаунта не позже момента подписания (UTC ISO-8601)',
  })
  last_known_block_time!: string | null;

  @Field(() => Int, {
    nullable: true,
    description: 'Номер блока, до которого синхронизирован локальный индекс кооператива',
  })
  synced_to_block!: number | null;

  @Field(() => String, {
    nullable: true,
    description: 'Время блока, до которого синхронизирован локальный индекс кооператива (UTC ISO-8601)',
  })
  synced_to_time!: string | null;
}

@ObjectType('PermissionIndexStatus', {
  description: 'Состояние синхронизации локального индекса истории ключей аккаунтов кооператива',
})
export class PermissionIndexStatusDTO implements IPermissionIndexStatus {
  @Field(() => PermissionIndexSyncStatus, {
    description: 'Текущий статус синхронизации локального индекса',
  })
  status!: PermissionIndexSyncStatus;

  @Field(() => Int, { description: 'Номер последнего блока блокчейна' })
  head_block!: number;

  @Field(() => Int, { description: 'Номер последнего обработанного блока' })
  current_block!: number;

  @Field(() => String, {
    nullable: true,
    description: 'Время последнего обработанного блока (UTC ISO-8601)',
  })
  current_block_time!: string | null;

  @Field(() => Int, {
    nullable: true,
    description: 'Количество необработанных событий в очереди синхронизации',
  })
  stream_lag!: number | null;

  @Field(() => Int, { description: 'Количество аккаунтов кооператива в локальном индексе ключей' })
  indexed_accounts_count!: number;

  @Field(() => Int, { description: 'Общее количество записей истории ключей в локальном индексе' })
  total_records_count!: number;
}
