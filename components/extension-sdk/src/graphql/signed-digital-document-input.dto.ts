/**
 * Входные типы подписанного документа: подпись, которую пайщик передаёт с
 * интерфейса.
 *
 * Номинальной связи с контрактами ядра (`ISignedDocument` из
 * `@coopenomics/innercoop`, `IChainDocument2` из `cooptypes`) нет: SDK от них
 * не зависит. Совместимость структурная, её сверяет `extension-kit`.
 */
import { Field, InputType } from '@nestjs/graphql';
import { ArrayMinSize, IsArray, IsNumber, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { GraphQLJSON } from 'graphql-type-json';
import { serializeDocumentMeta } from '@coopenomics/signing';

/** Одна подпись под документом. */
@InputType('SignatureInfoInput')
export class SignatureInfoInputDTO {
  @Field(() => Number, { description: 'Идентификатор номера подписи' })
  @IsNumber()
  public readonly id!: number;

  @Field(() => String, { description: 'Аккаунт подписавшего' })
  @IsString()
  public readonly signer!: string;

  @Field(() => String, { description: 'Публичный ключ' })
  @IsString()
  public readonly public_key!: string;

  @Field(() => String, { description: 'Подпись хэша' })
  @IsString()
  public readonly signature!: string;

  @Field(() => String, { description: 'Время подписания' })
  @IsString()
  public readonly signed_at!: string;

  @Field(() => String, { description: 'Подписанный хэш' })
  @IsString()
  public readonly signed_hash!: string;

  @Field(() => String, { description: 'Мета-данные подписи' })
  @IsString()
  public readonly meta!: string;
}

/** Документ в цепи: метаданные строкой JSON, подписи как есть. */
export interface ChainDocumentFields {
  version: string;
  hash: string;
  doc_hash: string;
  meta_hash: string;
  meta: string;
  signatures: SignatureInfoInputDTO[];
}

/** Подписанный документ: хэши, метаданные и подписи. */
@InputType('SignedDigitalDocumentInput')
export class SignedDigitalDocumentInputDTO {
  @Field(() => String, { description: 'Версия стандарта документа' })
  @IsString()
  public readonly version!: string;

  @Field(() => String, { description: 'Общий хэш (doc_hash + meta_hash)' })
  @IsString()
  public readonly hash!: string;

  @Field(() => String, { description: 'Хэш содержимого документа' })
  @IsString()
  public readonly doc_hash!: string;

  @Field(() => String, { description: 'Хэш мета-данных' })
  @IsString()
  public readonly meta_hash!: string;

  @Field(() => GraphQLJSON, { description: 'Метаинформация документа' })
  public readonly meta!: any;

  @Field(() => [SignatureInfoInputDTO], { description: 'Вектор подписей' })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SignatureInfoInputDTO)
  public readonly signatures!: SignatureInfoInputDTO[];

  constructor(data: SignedDigitalDocumentInputDTO) {
    Object.assign(this, data);
  }

  /** Документ в форме цепи: метаданные — строкой, по которой подписан meta_hash. */
  toDocument(): ChainDocumentFields {
    return {
      version: this.version,
      hash: this.hash,
      doc_hash: this.doc_hash,
      meta_hash: this.meta_hash,
      meta: serializeDocumentMeta(this.meta, this.version),
      signatures: this.signatures,
    };
  }
}
