import { Field, Float, InputType, Int, ObjectType } from '@nestjs/graphql';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { createPaginationResult } from '@coopenomics/extension-kit';
import {
  SberEnvironment,
  SberpollCertificateAlertLevel,
  SberpollResolveUnmatchedAction,
  SberpollUnmatchedReasonCode,
  SberpollUnmatchedStatus,
} from '../../domain/enums/sberpoll.enums';

@ObjectType('SberpollStatus', {
  description: 'Сводка состояния подключения и синхронизации робота Сбер-платежей',
})
export class SberpollStatusDTO {
  @Field(() => Boolean, { description: 'Настроены ли основные параметры подключения к банку' })
  configured!: boolean;

  @Field(() => SberEnvironment, { description: 'Выбранная среда подключения (песочница или промышленный контур)' })
  env!: SberEnvironment;

  @Field(() => String, { description: 'Номер расчётного счёта кооператива' })
  accountNumber!: string;

  @Field(() => Int, { description: 'Интервал автоматического опроса выписки в минутах' })
  pollIntervalMinutes!: number;

  @Field(() => Boolean, { description: 'Задан ли идентификатор приложения банка' })
  hasClientId!: boolean;

  @Field(() => Boolean, { description: 'Задан ли секрет приложения банка' })
  hasClientSecret!: boolean;

  @Field(() => Boolean, { description: 'Загружен ли клиентский сертификат для защищённого соединения' })
  hasCertificate!: boolean;

  @Field(() => Boolean, { description: 'Задан ли токен доступа к выписке' })
  hasAccessToken!: boolean;

  @Field(() => Boolean, { description: 'Задан ли токен автоматического продления доступа' })
  hasRefreshToken!: boolean;

  @Field(() => Boolean, { description: 'Обнаружены ли избыточные права на списание средств в токене' })
  hasExcessiveScopes!: boolean;

  @Field(() => String, { nullable: true, description: 'Фактический набор прав (scope), выданный банком для текущего токена' })
  tokenScope?: string | null;

  @Field(() => Date, { nullable: true, description: 'Время окончания действия текущего токена доступа' })
  accessTokenExpiresAt?: Date | null;

  @Field(() => Date, { nullable: true, description: 'Дата окончания действия токена автоматического продления' })
  refreshTokenExpiresAt?: Date | null;

  @Field(() => String, { nullable: true, description: 'Имя владельца загруженного клиентского сертификата' })
  certificateSubjectCn?: string | null;

  @Field(() => Date, { nullable: true, description: 'Дата окончания действия клиентского сертификата' })
  p12ExpiresAt?: Date | null;

  @Field(() => SberpollCertificateAlertLevel, { description: 'Уровень предупреждения по сроку действия сертификата' })
  certificateAlertLevel!: SberpollCertificateAlertLevel;

  @Field(() => Date, { nullable: true, description: 'Дата последнего обновления секрета приложения' })
  clientSecretRotatedAt?: Date | null;

  @Field(() => Date, { nullable: true, description: 'Время последней успешной синхронизации выписки' })
  lastSuccessAt?: Date | null;

  @Field(() => String, { nullable: true, description: 'Дата последней полной ночной сверки выписки' })
  lastFullReconcileDate?: string | null;

  @Field(() => String, { nullable: true, description: 'Код последней ошибки синхронизации' })
  lastErrorCode?: string | null;

  @Field(() => Date, { nullable: true, description: 'Время последней ошибки синхронизации' })
  lastErrorAt?: Date | null;

  @Field(() => Int, { description: 'Количество подряд идущих ошибок синхронизации' })
  consecutiveFailures!: number;

  @Field(() => String, { nullable: true, description: 'Режим последней выполненной синхронизации выписки' })
  lastSyncMode?: string | null;

  @Field(() => String, { nullable: true, description: 'Дата выписки в последней выполненной синхронизации' })
  lastSyncStatementDate?: string | null;

  @Field(() => Int, { description: 'Число страниц выписки, загруженных в последней синхронизации' })
  lastSyncPagesFetched!: number;

  @Field(() => Int, { description: 'Общее число операций, полученных от банка в последней синхронизации' })
  lastSyncTransactionsSeen!: number;

  @Field(() => Int, { description: 'Число входящих операций, обработанных в последней синхронизации' })
  lastSyncCreditProcessed!: number;

  @Field(() => Int, { description: 'Число исходящих операций, пропущенных в последней синхронизации' })
  lastSyncDebitSkipped!: number;

  @Field(() => Int, { description: 'Число платежей, подтверждённых автоматически в последней синхронизации' })
  lastSyncMatchedCount!: number;

  @Field(() => Int, { description: 'Число новых поступлений к разбору из последней синхронизации' })
  lastSyncUnmatchedCount!: number;

  @Field(() => Int, { description: 'Число уже учтённых повторных операций в последней синхронизации' })
  lastSyncDuplicateCount!: number;

  @Field(() => Int, { description: 'Количество открытых несопоставленных поступлений' })
  openUnmatchedCount!: number;
}

@ObjectType('SberpollUnmatchedTransaction', {
  description: 'Входящая банковская операция, не сопоставленная с ожидающим платежом автоматически',
})
export class SberpollUnmatchedTransactionDTO {
  @Field(() => String, { description: 'Идентификатор записи' })
  id!: string;

  @Field(() => String, { description: 'Идентификатор банковской операции в выписке' })
  operationId!: string;

  @Field(() => String, { description: 'Номер расчётного счёта получателя' })
  accountNumber!: string;

  @Field(() => Date, { description: 'Дата и время банковской операции' })
  transactionDate!: Date;

  @Field(() => Float, { description: 'Сумма поступления' })
  amount!: number;

  @Field(() => String, { description: 'Валюта поступления' })
  currency!: string;

  @Field(() => String, { nullable: true, description: 'ИНН плательщика' })
  payerInn?: string | null;

  @Field(() => String, { nullable: true, description: 'Наименование или ФИО плательщика' })
  payerName?: string | null;

  @Field(() => String, { description: 'Назначение платежа из банковской выписки' })
  paymentPurpose!: string;

  @Field(() => String, { nullable: true, description: 'Распознанный номер платежа в назначении' })
  extractedMarker?: string | null;

  @Field(() => SberpollUnmatchedReasonCode, { description: 'Причина, по которой поступление требует разбора' })
  reasonCode!: SberpollUnmatchedReasonCode;

  @Field(() => String, { nullable: true, description: 'Идентификатор связанного платежа-кандидата' })
  candidatePaymentId?: string | null;

  @Field(() => SberpollUnmatchedStatus, { description: 'Статус разбора поступления' })
  status!: SberpollUnmatchedStatus;

  @Field(() => String, { nullable: true, description: 'Логин сотрудника, выполнившего разбор' })
  resolvedBy?: string | null;

  @Field(() => Date, { nullable: true, description: 'Дата и время разбора поступления' })
  resolvedAt?: Date | null;

  @Field(() => Date, { description: 'Дата и время фиксации записи' })
  createdAt!: Date;
}

@ObjectType('PaginatedSberpollUnmatchedTransactions', {
  description: 'Постраничный список несопоставленных банковских поступлений',
})
export class PaginatedSberpollUnmatchedDTO extends createPaginationResult(
  SberpollUnmatchedTransactionDTO,
  'PaginatedSberpollUnmatchedTransactionsBase'
) {}

@ObjectType('SberpollTestConnectionResult', {
  description: 'Результат проверки соединения с банком',
})
export class SberpollTestConnectionResultDTO {
  @Field(() => Boolean, { description: 'Успешно ли установлено соединение и получена выписка' })
  ok!: boolean;

  @Field(() => String, { description: 'Проверенный расчётный счёт' })
  accountNumber!: string;

  @Field(() => Int, { description: 'Количество операций в тестовом ответе выписки' })
  transactionsSampleCount!: number;

  @Field(() => String, { nullable: true, description: 'Код ошибки при сбое проверки' })
  errorCode?: string | null;

  @Field(() => String, { description: 'Пояснение результата проверки' })
  message!: string;
}

@ObjectType('SberpollSyncResult', {
  description: 'Итог выполнения синхронизации банковской выписки',
})
export class SberpollSyncResultDTO {
  @Field(() => Boolean, { description: 'Пропущен ли запуск из-за уже выполняемой синхронизации' })
  skipped!: boolean;

  @Field(() => String, { description: 'Режим синхронизации (инкрементальный или за выбранную дату)' })
  mode!: string;

  @Field(() => String, { nullable: true, description: 'Дата выписки, за которую выполнена сверка' })
  statementDate?: string | null;

  @Field(() => Int, { description: 'Число загруженных страниц выписки' })
  pagesFetched!: number;

  @Field(() => Int, { description: 'Всего просмотрено операций выписки' })
  transactionsSeen!: number;

  @Field(() => Int, { description: 'Обработано входящих поступлений' })
  creditProcessed!: number;

  @Field(() => Int, { description: 'Автоматически подтверждено платежей' })
  matchedCount!: number;

  @Field(() => Int, { description: 'Записано несопоставленных поступлений' })
  unmatchedCount!: number;

  @Field(() => Int, { description: 'Пропущено повторных операций' })
  duplicateCount!: number;

  @Field(() => Int, { description: 'Пропущено исходящих операций' })
  debitSkippedCount!: number;
}

@InputType('SberpollUnmatchedFilterInput', {
  description: 'Фильтр списка несопоставленных банковских поступлений',
})
export class SberpollUnmatchedFilterInputDTO {
  @Field(() => SberpollUnmatchedStatus, { nullable: true, description: 'Фильтр по статусу разбора' })
  @IsOptional()
  @IsEnum(SberpollUnmatchedStatus)
  status?: SberpollUnmatchedStatus;

  @Field(() => SberpollUnmatchedReasonCode, { nullable: true, description: 'Фильтр по причине расхождения' })
  @IsOptional()
  @IsEnum(SberpollUnmatchedReasonCode)
  reasonCode?: SberpollUnmatchedReasonCode;

  @Field(() => String, { nullable: true, description: 'Фильтр по ИНН плательщика' })
  @IsOptional()
  @IsString()
  payerInn?: string;
}

@InputType('SberpollConfigureCredentialsInput', {
  description: 'Параметры подключения к банковской выписке Сбера',
})
export class SberpollConfigureCredentialsInputDTO {
  @Field(() => SberEnvironment, { nullable: true, description: 'Среда подключения (по умолчанию промышленный контур)' })
  @IsOptional()
  @IsEnum(SberEnvironment)
  env?: SberEnvironment;

  @Field(() => String, { description: 'Номер расчётного счёта (20 цифр)' })
  @IsString()
  accountNumber!: string;

  @Field(() => String, { nullable: true, description: 'Идентификатор приложения банка' })
  @IsOptional()
  @IsString()
  clientId?: string;

  @Field(() => String, { nullable: true, description: 'Секретный ключ приложения банка' })
  @IsOptional()
  @IsString()
  clientSecret?: string;

  @Field(() => String, { nullable: true, description: 'Токен доступа к выписке' })
  @IsOptional()
  @IsString()
  accessToken?: string;

  @Field(() => String, { nullable: true, description: 'Токен продления доступа к выписке' })
  @IsOptional()
  @IsString()
  refreshToken?: string;

  @Field(() => String, { nullable: true, description: 'Перечень прав, выданных токену в кабинете банка' })
  @IsOptional()
  @IsString()
  tokenScope?: string;

  @Field(() => Int, { nullable: true, description: 'Интервал опроса выписки в минутах (от 1 до 59)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(59)
  pollIntervalMinutes?: number;
}

@InputType('SberpollUploadCertificateInput', {
  description: 'Загрузка клиентского сертификата .p12 и пароля к нему',
})
export class SberpollUploadCertificateInputDTO {
  @Field(() => String, { description: 'Содержимое файла .p12 в кодировке base64' })
  @IsString()
  p12Base64!: string;

  @Field(() => String, { description: 'Пароль от контейнера сертификата .p12' })
  @IsString()
  passphrase!: string;
}

@InputType('SberpollTriggerSyncInput', {
  description: 'Параметры ручного запуска синхронизации выписки',
})
export class SberpollTriggerSyncInputDTO {
  @Field(() => String, { nullable: true, description: 'Дата выписки в формате ГГГГ-ММ-ДД (необязательно)' })
  @IsOptional()
  @IsString()
  statementDate?: string;
}

@InputType('SberpollResolveUnmatchedInput', {
  description: 'Параметры ручного разбора несопоставленного поступления',
})
export class SberpollResolveUnmatchedInputDTO {
  @Field(() => String, { description: 'Идентификатор записи несопоставленного поступления' })
  @IsString()
  id!: string;

  @Field(() => SberpollResolveUnmatchedAction, { description: 'Действие: привязать к платежу или игнорировать' })
  @IsEnum(SberpollResolveUnmatchedAction)
  action!: SberpollResolveUnmatchedAction;

  @Field(() => String, { nullable: true, description: 'Хэш ожидающего входящего платежа при привязке' })
  @IsOptional()
  @IsString()
  paymentHash?: string;

  @Field(() => Boolean, { nullable: true, description: 'Подтверждение операции разбора' })
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}

@ObjectType('SberpollOAuthUrl', {
  description: 'Ссылка авторизации СберБизнес ID (только чтение выписки)',
})
export class SberpollOAuthUrlDTO {
  @Field(() => String, { description: 'Готовый адрес перехода на страницу входа СберБизнес ID' })
  authorizeUrl!: string;

  @Field(() => String, { description: 'Адрес возврата Redirect URI, включённый в ссылку' })
  redirectUri!: string;
}

@InputType('SberpollCreateOAuthUrlInput', {
  description: 'Запрос ссылки входа через СберБизнес ID',
})
export class SberpollCreateOAuthUrlInputDTO {
  @Field(() => String, { description: 'Адрес возврата Redirect URI на узле кооператива' })
  @IsString()
  redirectUri!: string;
}

@InputType('SberpollCompleteOAuthInput', {
  description: 'Завершение входа через СберБизнес ID: обмен одноразового кода на токены доступа',
})
export class SberpollCompleteOAuthInputDTO {
  @Field(() => String, { description: 'Одноразовый код авторизации из параметра code' })
  @IsString()
  code!: string;

  @Field(() => String, { description: 'Защищённый параметр state, возвращённый банком' })
  @IsString()
  oauthState!: string;

  @Field(() => String, { description: 'Адрес возврата Redirect URI, использованный при старте входа' })
  @IsString()
  redirectUri!: string;
}
