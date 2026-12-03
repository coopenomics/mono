/**
 * Сертификат подписанта — кто стоит за учётным именем под подписью: ФИО
 * пайщика, ИНН предпринимателя, реквизиты организации и её представителя.
 *
 * Поле `type` конструктор задаёт сам по классу сертификата. Во входных
 * полях `type` необязателен и любого перечисления: ядро передаёт доменный
 * объект со своим `InnerAccountType`, приложение — данные из ядра как есть.
 */
import { Directive, Field, ObjectType } from '@nestjs/graphql';
import { AccountType } from './account-type.enum';

/** Представитель организации. */
export interface RepresentedByCertificateFields {
  first_name: string;
  last_name: string;
  middle_name: string;
  position: string;
}

/** Пайщик — физическое лицо. */
export interface IndividualCertificateFields {
  type?: string;
  username: string;
  first_name: string;
  last_name: string;
  middle_name?: string;
}

/** Пайщик — индивидуальный предприниматель. */
export interface EntrepreneurCertificateFields extends IndividualCertificateFields {
  inn: string;
}

/** Пайщик — организация. */
export interface OrganizationCertificateFields {
  type?: string;
  username: string;
  short_name: string;
  inn: string;
  ogrn: string;
  represented_by: RepresentedByCertificateFields;
}

/** Любой из сертификатов. */
export type CertificateFields =
  | IndividualCertificateFields
  | EntrepreneurCertificateFields
  | OrganizationCertificateFields;

@ObjectType('RepresentedByCertificate')
@Directive('@shareable')
export class RepresentedByCertificateDTO {
  @Field(() => String, { description: 'Имя' })
  first_name: string;

  @Field(() => String, { description: 'Фамилия' })
  last_name: string;

  @Field(() => String, { description: 'Отчество' })
  middle_name: string;

  @Field(() => String, { description: 'Должность' })
  position: string;

  constructor(data: RepresentedByCertificateFields) {
    this.first_name = data.first_name;
    this.last_name = data.last_name;
    this.middle_name = data.middle_name;
    this.position = data.position;
  }
}

@ObjectType('IndividualCertificate')
@Directive('@shareable')
export class IndividualCertificateDTO {
  @Field(() => AccountType, { description: 'Тип аккаунта' })
  type: AccountType.individual;

  @Field(() => String, { description: 'Имя аккаунта' })
  username: string;

  @Field(() => String, { description: 'Имя' })
  first_name: string;

  @Field(() => String, { description: 'Фамилия' })
  last_name: string;

  @Field(() => String, { nullable: true, description: 'Отчество' })
  middle_name?: string;

  constructor(data: IndividualCertificateFields) {
    this.type = AccountType.individual;
    this.username = data.username;
    this.first_name = data.first_name;
    this.last_name = data.last_name;
    this.middle_name = data.middle_name;
  }

  /** Признак члена объединения `UserCertificateUnion`: ФИО без ИНН и ОГРН. */
  static isTypeOf(value: any): boolean {
    return value.username && value.first_name && value.last_name && !value.details && !value.ogrn && !value.inn;
  }
}

@ObjectType('EntrepreneurCertificate')
@Directive('@shareable')
export class EntrepreneurCertificateDTO {
  @Field(() => AccountType, { description: 'Тип аккаунта' })
  type: AccountType.entrepreneur;

  @Field(() => String, { description: 'Имя аккаунта' })
  username: string;

  @Field(() => String, { description: 'Имя' })
  first_name: string;

  @Field(() => String, { description: 'Фамилия' })
  last_name: string;

  @Field(() => String, { nullable: true, description: 'Отчество' })
  middle_name?: string;

  @Field(() => String, { description: 'ИНН' })
  inn: string;

  constructor(data: EntrepreneurCertificateFields) {
    this.type = AccountType.entrepreneur;
    this.username = data.username;
    this.first_name = data.first_name;
    this.last_name = data.last_name;
    this.middle_name = data.middle_name;
    this.inn = data.inn;
  }

  /** Признак члена объединения: ФИО и ИНН без ОГРН. */
  static isTypeOf(value: any): boolean {
    return value.username && value.first_name && value.last_name && value.inn && !value.ogrn;
  }
}

@ObjectType('OrganizationCertificate')
@Directive('@shareable')
export class OrganizationCertificateDTO {
  @Field(() => AccountType, { description: 'Тип аккаунта' })
  type: AccountType.organization;

  @Field(() => String, { description: 'Имя аккаунта' })
  username: string;

  @Field(() => String, { description: 'Короткое название организации' })
  short_name: string;

  @Field(() => String, { description: 'ИНН' })
  inn: string;

  @Field(() => String, { description: 'ОГРН' })
  ogrn: string;

  @Field(() => RepresentedByCertificateDTO, { description: 'Данные представителя' })
  represented_by: RepresentedByCertificateDTO;

  constructor(data: OrganizationCertificateFields) {
    this.type = AccountType.organization;
    this.username = data.username;
    this.short_name = data.short_name;
    this.inn = data.inn;
    this.ogrn = data.ogrn;
    this.represented_by = new RepresentedByCertificateDTO(data.represented_by);
  }

  /** Признак члена объединения: ИНН и ОГРН. */
  static isTypeOf(value: any): boolean {
    return value.username && value.inn && value.ogrn;
  }
}
