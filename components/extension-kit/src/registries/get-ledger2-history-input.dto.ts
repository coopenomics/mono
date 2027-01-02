import { Field, Int, InputType } from '@nestjs/graphql';
import { validationMessage } from '../errors/domain-error';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsInt,
  Min,
  Max,
  IsIn,
  IsArray,
  IsDate,
  Matches,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

/**
 * Input для `getLedger2History`. Все фильтры серверные — клиент не
 * фильтрует в памяти, иначе при пагинации выпадают значения.
 */
@InputType('GetLedger2HistoryInput')
export class GetLedger2HistoryInputDTO {
  @Field(() => String)
  @IsString()
  @IsNotEmpty()
  coopname!: string;

  @Field(() => Int, { nullable: true, description: 'Бух.счёт (×1000): 51000/80000/86000 — для debit/credit действий.' })
  @IsOptional()
  @IsInt()
  accountId?: number;

  @Field(() => String, {
    nullable: true,
    description: 'eosio::name кошелька (`w.<contract>.<waltype>`) — для walletop действий.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(13)
  walletName?: string;

  @Field(() => [String], {
    nullable: true,
    description: 'Имена blockchain-действий: apply | walletop | debit | credit',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  actionNames?: string[];

  @Field(() => [String], {
    nullable: true,
    description: 'OPERATION_REGISTRY коды: o.cap.lend, o.wal.depcpl, o.mig.minshr и т.д.',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  operationCodes?: string[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  username?: string;

  @Field(() => String, { nullable: true, description: 'process_hash (hex-64) для выборки всех действий одной операции' })
  @IsOptional()
  @IsString()
  @MaxLength(66)
  // Пустая строка и мусор прежде проходили как «фильтра нет»: выборка молча
  // разворачивалась на ВЕСЬ журнал кооператива, и вызывающий получал чужие
  // проводки, считая их ниткой своего процесса. Отсутствие фильтра теперь
  // выражается только отсутствием поля.
  @Matches(/^[0-9a-fA-F]{64}$/, {
    message: validationMessage('ledger2.getLedger2HistoryInput.processHashInvalidFormat'),
  })
  processHash?: string;

  @Field(() => String, {
    nullable: true,
    description:
      'global_sequence родительского apply: возвращает только inline-сибсов (walletop/debit/credit) этого apply через точечную связь parser2 (transaction_id + creator_action_ordinal=apply.action_ordinal).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  @Matches(/^\d{1,19}$/)
  parentApplyGlobalSequence?: string;

  @Field(() => String, {
    nullable: true,
    description: '№ операции = apply.global_sequence. Точечная адресация одной apply-группы (apply + walletop/debit/credit).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  @Matches(/^\d{1,19}$/)
  applyGlobalSequence?: string;

  @Field(() => String, {
    nullable: true,
    description: '№ движения по кошельку = walletop.global_sequence. Уникален.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  @Matches(/^\d{1,19}$/)
  walletopGlobalSequence?: string;

  @Field(() => Date, { nullable: true })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  dateFrom?: Date;

  @Field(() => Date, { nullable: true })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  dateTo?: Date;

  @Field(() => Int, { nullable: true, defaultValue: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @Field(() => Int, { nullable: true, defaultValue: 50 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  @Field(() => String, { nullable: true, defaultValue: 'DESC' })
  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  sortOrder?: 'ASC' | 'DESC';
}
