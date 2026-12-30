import { Field, InputType, Int, ObjectType } from '@nestjs/graphql';
import { createPaginationResult } from '@coopenomics/extension-kit';
import { ArrayNotEmpty, IsArray, IsBoolean, IsEnum, IsOptional, IsString, Matches } from 'class-validator';
import {
  DataExportChallengeMethod,
  DataExportJobStatus,
  DataExportSection,
  DataExportTableFormat,
} from '../enums/data-export.enums';

@ObjectType('DataExportConfig', {
  description: 'Параметры и доступность выгрузки данных кооператива для текущего председателя',
})
export class DataExportConfigDTO {
  @Field(() => Boolean, { description: 'Доступен ли канал двухфакторного подтверждения для запуска выгрузки' })
  verificationAvailable!: boolean;

  @Field(() => DataExportChallengeMethod, {
    nullable: true,
    description: 'Способ подтверждения запуска (приложение-аутентификатор или электронная почта)',
  })
  verificationMethod!: DataExportChallengeMethod | null;

  @Field(() => String, {
    nullable: true,
    description: 'Маскированный адрес электронной почты, на который направляется код подтверждения',
  })
  maskedEmail!: string | null;

  @Field(() => Boolean, { description: 'Доступно ли файловое хранилище для выгрузки чеков платежей и файлов расходов' })
  attachmentsAvailable!: boolean;

  @Field(() => Int, { description: 'Срок хранения готового архива на сервере в секундах' })
  fileTtlSeconds!: number;

  @Field(() => Int, { description: 'Срок действия одноразовой ссылки скачивания в секундах' })
  downloadTokenTtlSeconds!: number;

  @Field(() => [DataExportSection], { description: 'Список доступных разделов выгрузки' })
  availableSections!: DataExportSection[];
}

@InputType('RequestDataExportChallengeInput', {
  description: 'Параметры запроса на подтверждение запуска выгрузки данных кооператива',
})
export class RequestDataExportChallengeInputDTO {
  @Field(() => [DataExportSection], { description: 'Выбранные разделы кооператива для выгрузки' })
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(DataExportSection, { each: true })
  sections!: DataExportSection[];

  @Field(() => DataExportTableFormat, {
    defaultValue: DataExportTableFormat.XLSX,
    description: 'Формат табличных файлов в архиве',
  })
  @IsEnum(DataExportTableFormat)
  tableFormat!: DataExportTableFormat;

  @Field(() => Boolean, {
    defaultValue: true,
    description: 'Включить в архив PDF-файлы подписанных документов и файлы электронных подписей (.coopsig)',
  })
  @IsBoolean()
  includeDocumentFiles!: boolean;

  @Field(() => Boolean, {
    defaultValue: true,
    description: 'Включить в архив приложенные чеки платежей и файлы расходов',
  })
  @IsBoolean()
  includeAttachments!: boolean;

  @Field(() => Date, { nullable: true, description: 'Начало периода выборки (необязательно)' })
  @IsOptional()
  dateFrom?: Date | null;

  @Field(() => Date, { nullable: true, description: 'Окончание периода выборки (необязательно)' })
  @IsOptional()
  dateTo?: Date | null;
}

@ObjectType('DataExportChallenge', {
  description: 'Параметры активного запроса двухфакторного подтверждения выгрузки',
})
export class DataExportChallengeDTO {
  @Field(() => String, { description: 'Токен запроса подтверждения' })
  challengeToken!: string;

  @Field(() => DataExportChallengeMethod, { description: 'Требуемый способ подтверждения' })
  method!: DataExportChallengeMethod;

  @Field(() => String, { nullable: true, description: 'Маскированный адрес почты для получения кода' })
  maskedEmail!: string | null;

  @Field(() => Int, { description: 'Оставшийся срок действия запроса подтверждения в секундах' })
  expiresSeconds!: number;

  @Field(() => Int, { description: 'Пауза до повторной отправки письма с кодом в секундах' })
  cooldownSeconds!: number;
}

@InputType('ConfirmDataExportInput', {
  description: 'Подтверждение запуска выгрузки одноразовым кодом',
})
export class ConfirmDataExportInputDTO {
  @Field(() => String, { description: 'Токен запроса подтверждения' })
  @IsString()
  challengeToken!: string;

  @Field(() => String, { description: 'Шестизначный код подтверждения' })
  @IsString()
  @Matches(/^\d{6}$/)
  verificationCode!: string;
}

@InputType('ResendDataExportChallengeInput', {
  description: 'Повторная отправка кода подтверждения выгрузки на электронную почту',
})
export class ResendDataExportChallengeInputDTO {
  @Field(() => String, { description: 'Токен запроса подтверждения' })
  @IsString()
  challengeToken!: string;
}

@ObjectType('DataExportSummary', {
  description: 'Сводка по объёму выгруженных данных в архиве',
})
export class DataExportSummaryDTO {
  @Field(() => Int, { description: 'Общее число строк в таблицах реестров' })
  totalRows!: number;

  @Field(() => Int, { description: 'Число выгруженных PDF-документов с подписями' })
  pdfCount!: number;

  @Field(() => Int, { description: 'Число выгруженных приложенных файлов платежей и расходов' })
  attachmentCount!: number;

  @Field(() => Int, { description: 'Число предупреждений при формировании архива' })
  warningCount!: number;
}

@ObjectType('DataExportJob', {
  description: 'Задание на выгрузку реестров и подписанных документов кооператива',
})
export class DataExportJobDTO {
  @Field(() => String, { description: 'Идентификатор задания выгрузки' })
  id!: string;

  @Field(() => String, { description: 'Имя инициатора выгрузки' })
  createdByUsername!: string;

  @Field(() => [DataExportSection], { description: 'Разделы, включённые в выгрузку' })
  sections!: DataExportSection[];

  @Field(() => DataExportTableFormat, { description: 'Формат таблиц в архиве' })
  tableFormat!: DataExportTableFormat;

  @Field(() => Boolean, { description: 'Включены ли PDF-файлы и подписи .coopsig' })
  includeDocumentFiles!: boolean;

  @Field(() => Boolean, { description: 'Включены ли приложенные чеки и файлы расходов' })
  includeAttachments!: boolean;

  @Field(() => Date, { nullable: true, description: 'Начало периода выборки' })
  dateFrom!: Date | null;

  @Field(() => Date, { nullable: true, description: 'Окончание периода выборки' })
  dateTo!: Date | null;

  @Field(() => DataExportChallengeMethod, { description: 'Способ подтверждения запуска' })
  verificationMethod!: DataExportChallengeMethod;

  @Field(() => DataExportJobStatus, { description: 'Текущий статус задания' })
  status!: DataExportJobStatus;

  @Field(() => Int, { description: 'Прогресс подготовки архива в процентах' })
  progressPercent!: number;

  @Field(() => String, { nullable: true, description: 'Текущий этап подготовки архива' })
  progressMessage!: string | null;

  @Field(() => String, { nullable: true, description: 'Имя файла итогового архива' })
  fileName!: string | null;

  @Field(() => String, { nullable: true, description: 'Размер итогового архива в байтах' })
  sizeBytes!: string | null;

  @Field(() => String, { nullable: true, description: 'Контрольная сумма SHA-256 итогового архива' })
  checksumSha256!: string | null;

  @Field(() => DataExportSummaryDTO, { nullable: true, description: 'Сводка по выгруженным записям и файлам' })
  summary!: DataExportSummaryDTO | null;

  @Field(() => String, { nullable: true, description: 'Код ошибки при неудачной сборке' })
  errorCode!: string | null;

  @Field(() => String, { nullable: true, description: 'Описание ошибки при неудачной сборке' })
  errorMessage!: string | null;

  @Field(() => Int, { description: 'Количество скачиваний архива' })
  downloadCount!: number;

  @Field(() => Date, { nullable: true, description: 'Дата последнего скачивания' })
  lastDownloadedAt!: Date | null;

  @Field(() => Date, { nullable: true, description: 'Дата начала подготовки' })
  startedAt!: Date | null;

  @Field(() => Date, { nullable: true, description: 'Дата завершения подготовки' })
  completedAt!: Date | null;

  @Field(() => Date, { nullable: true, description: 'Срок хранения архива на сервере' })
  expiresAt!: Date | null;

  @Field(() => Date, { description: 'Дата создания задания' })
  createdAt!: Date;
}

export const PaginatedDataExportJobsDTO = createPaginationResult(DataExportJobDTO, 'PaginatedDataExportJobs');

@ObjectType('DataExportDownloadToken', {
  description: 'Временная одноразовая ссылка для скачивания готового архива выгрузки',
})
export class DataExportDownloadTokenDTO {
  @Field(() => String, { description: 'Относительный путь скачивания на сервере API' })
  downloadPath!: string;

  @Field(() => String, { description: 'Полная временная ссылка для скачивания файла' })
  downloadUrl!: string;

  @Field(() => Int, { description: 'Срок действия одноразовой ссылки в секундах' })
  expiresSeconds!: number;
}
