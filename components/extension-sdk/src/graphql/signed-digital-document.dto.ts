/**
 * Выходные типы подписанного документа: подпись и документ с подписями.
 *
 * Поле `SignatureInfo.signer_certificate` (сертификат подписанта — ФИО под
 * подписью) добавляет резолвер `SignerCertificateResolver` этого же подпути:
 * в цепи у подписи есть только учётное имя `signer`, сертификат ядро
 * подмешивает к подписи при чтении. Приложение, которое отдаёт подписи,
 * подключает этот резолвер провайдером: без него поле в подграфе приложения
 * отсутствует, и федерация не сведёт схему.
 */
import { Directive, Field, ObjectType } from '@nestjs/graphql';
import { GraphQLJSON } from 'graphql-type-json';
import { IsString, ValidateNested } from 'class-validator';

/** Реквизиты одной подписи под документом. */
@ObjectType('SignatureInfo')
@Directive('@shareable')
export class SignatureInfoDTO {
  @Field(() => Number)
  public readonly id!: number;

  @Field(() => String)
  @IsString()
  public readonly signer!: string;

  @Field(() => String)
  @IsString()
  public readonly public_key!: string;

  @Field(() => String)
  @IsString()
  public readonly signature!: string;

  @Field(() => String)
  @IsString()
  public readonly signed_at!: string;

  @Field(() => String)
  @IsString()
  public readonly signed_hash!: string;

  @Field(() => GraphQLJSON)
  public readonly meta!: any;

  @Field(() => Boolean, { nullable: true })
  public readonly is_valid?: boolean;
}

/**
 * Подписанный документ целиком.
 *
 * Конструктор переносит подписи как есть: поля совпадают по именам, а всё,
 * что ядро добавило сверх контракта (сертификат подписанта), резолвер
 * сертификата получает нетронутым.
 */
@ObjectType('SignedDigitalDocument')
@Directive('@shareable')
export class SignedDigitalDocumentDTO {
  @Field(() => String)
  @IsString()
  public readonly version!: string;

  @Field(() => String)
  @IsString()
  public readonly hash!: string;

  @Field(() => String)
  @IsString()
  public readonly doc_hash!: string;

  @Field(() => String)
  @IsString()
  public readonly meta_hash!: string;

  @Field(() => GraphQLJSON)
  public readonly meta!: any;

  @Field(() => [SignatureInfoDTO])
  @ValidateNested({ each: true })
  public readonly signatures!: SignatureInfoDTO[];

  constructor(data: {
    version: string;
    hash: string;
    doc_hash: string;
    meta_hash: string;
    meta: any;
    signatures: readonly any[];
  }) {
    this.version = data.version;
    this.hash = data.hash;
    this.doc_hash = data.doc_hash;
    this.meta_hash = data.meta_hash;
    this.meta = data.meta;
    this.signatures = data.signatures as SignatureInfoDTO[];
  }
}
