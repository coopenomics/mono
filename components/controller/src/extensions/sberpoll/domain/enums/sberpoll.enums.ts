import { registerEnumType } from '@nestjs/graphql';

/** Среда подключения к Sber API (набор «Компаниям»). */
export enum SberEnvironment {
  SANDBOX = 'sandbox',
  PRODUCTION = 'production',
}

registerEnumType(SberEnvironment, {
  name: 'SberEnvironment',
  description: 'Среда подключения к Sber API (тестовая песочница или промышленный контур)',
});

/** Причина помещения входящей операции в журнал несопоставленных поступлений. */
export enum SberpollUnmatchedReasonCode {
  NO_MARKER = 'NO_MARKER',
  PAYMENT_NOT_FOUND = 'PAYMENT_NOT_FOUND',
  AMOUNT_MISMATCH = 'AMOUNT_MISMATCH',
  CURRENCY_MISMATCH = 'CURRENCY_MISMATCH',
}

registerEnumType(SberpollUnmatchedReasonCode, {
  name: 'SberpollUnmatchedReasonCode',
  description: 'Причина, по которой входящая операция выписки не сопоставлена автоматически',
});

/** Статус записи журнала несопоставленных поступлений. */
export enum SberpollUnmatchedStatus {
  OPEN = 'OPEN',
  RESOLVED = 'RESOLVED',
  IGNORED = 'IGNORED',
}

registerEnumType(SberpollUnmatchedStatus, {
  name: 'SberpollUnmatchedStatus',
  description: 'Статус разбора несопоставленного банковского поступления',
});

/** Действие кассира или председателя при разборе несопоставленного поступления. */
export enum SberpollResolveUnmatchedAction {
  LINK_PAYMENT = 'LINK_PAYMENT',
  IGNORE = 'IGNORE',
}

registerEnumType(SberpollResolveUnmatchedAction, {
  name: 'SberpollResolveUnmatchedAction',
  description: 'Действие при ручном разборе несопоставленного поступления',
});

/** Статус срока действия клиентского сертификата .p12. */
export enum SberpollCertificateAlertLevel {
  NONE = 'NONE',
  MISSING = 'MISSING',
  EXPIRING_30D = 'EXPIRING_30D',
  EXPIRING_7D = 'EXPIRING_7D',
  EXPIRED = 'EXPIRED',
}

registerEnumType(SberpollCertificateAlertLevel, {
  name: 'SberpollCertificateAlertLevel',
  description: 'Уровень предупреждения о сроке действия клиентского сертификата .p12',
});

/** Направление банковской операции в выписке Sber API v2. */
export enum SberStatementDirection {
  CREDIT = 'CREDIT',
  DEBIT = 'DEBIT',
}

/** Обязательный минимальный read-only scope Sber API. */
export const SBER_READONLY_SCOPE = 'openid GET_STATEMENT_ACCOUNT';

/** Запрещённые write-права Sber API, нарушающие принцип минимальных привилегий. */
export const SBER_FORBIDDEN_WRITE_SCOPES: readonly string[] = [
  'PAY_DOC_RU',
  'PAY_DOC_CUR',
  'PAYROLL',
  'BUSINESS_CARDS_TRANSFER',
];

/** Имена таблиц расширения в PostgreSQL. */
export const SBERPOLL_TABLES = {
  CREDENTIALS: 'sberpoll_credentials',
  SYNC_STATE: 'sberpoll_sync_state',
  UNMATCHED_TRANSACTIONS: 'sberpoll_unmatched_transactions',
} as const;
