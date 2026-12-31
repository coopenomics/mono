import { registerEnumType } from '@nestjs/graphql';

/** Разделы данных кооператива, доступные для выгрузки в оффлайн-архив. */
export enum DataExportSection {
  PARTICIPANTS = 'PARTICIPANTS',
  DOCUMENTS = 'DOCUMENTS',
  PAYMENTS = 'PAYMENTS',
  MEETS = 'MEETS',
  EXPENSES = 'EXPENSES',
  LEDGER_ACCOUNTS = 'LEDGER_ACCOUNTS',
  LEDGER_POSTINGS = 'LEDGER_POSTINGS',
  POWERS_OF_ATTORNEY_AND_BRANCHES = 'POWERS_OF_ATTORNEY_AND_BRANCHES',
}

/** Формат табличных файлов в выгружаемом архиве. */
export enum DataExportTableFormat {
  XLSX = 'XLSX',
  CSV = 'CSV',
}

/** Статус фонового задания выгрузки. */
export enum DataExportJobStatus {
  QUEUED = 'QUEUED',
  RUNNING = 'RUNNING',
  READY = 'READY',
  FAILED = 'FAILED',
  EXPIRED = 'EXPIRED',
  DELETED = 'DELETED',
}

/** Канал двухфакторного подтверждения запуска выгрузки. */
export enum DataExportChallengeMethod {
  TOTP = 'TOTP',
  EMAIL = 'EMAIL',
}

registerEnumType(DataExportSection, {
  name: 'DataExportSection',
  description: 'Раздел реестров кооператива для выгрузки',
});

registerEnumType(DataExportTableFormat, {
  name: 'DataExportTableFormat',
  description: 'Формат таблиц в архиве выгрузки',
});

registerEnumType(DataExportJobStatus, {
  name: 'DataExportJobStatus',
  description: 'Статус подготовки выгрузки',
});

registerEnumType(DataExportChallengeMethod, {
  name: 'DataExportChallengeMethod',
  description: 'Способ подтверждения запуска выгрузки',
});
