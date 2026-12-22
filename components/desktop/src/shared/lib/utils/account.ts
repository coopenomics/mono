import {
  AccountTypes,
  type IAccount,
} from 'src/entities/Account/types'
import moment from 'src/shared/lib/utils/dates/moment';
import { t } from 'src/shared/i18n';

/**
 * Функция для получения отформатированного имени участника
 * @param account - объект аккаунта пользователя
 * @returns форматированное имя/наименование
 */
export const getName = (account: IAccount): string => {
  const d = account.private_account
  if (!d) return ''
  switch (d.type) {
    case AccountTypes.individual:
      return [d.individual_data?.last_name, d.individual_data?.first_name, d.individual_data?.middle_name]
        .filter(Boolean)
        .join(' ')
    case AccountTypes.entrepreneur:
      return t('utils.account.entrepreneurFullName', { lastName: d.entrepreneur_data?.last_name, firstName: d.entrepreneur_data?.first_name, middleName: d.entrepreneur_data?.middle_name })
    case AccountTypes.organization:
      return d.organization_data?.short_name ?? ''
    default:
      return ''
  }
}

const firstNonEmpty = (...values: Array<string | null | undefined>): string =>
  values.map((v) => v?.trim() ?? '').find(Boolean) ?? '';

/** Адрес регистрации / юридический адрес пайщика из приватных данных. */
export const getAccountAddress = (account: IAccount): string => {
  const d = account.private_account;
  if (!d) return '';
  if (d.type === AccountTypes.individual) {
    return firstNonEmpty(d.individual_data?.full_address);
  }
  if (d.type === AccountTypes.entrepreneur) {
    return firstNonEmpty(d.entrepreneur_data?.full_address, d.entrepreneur_data?.city);
  }
  if (d.type === AccountTypes.organization) {
    return firstNonEmpty(
      d.organization_data?.full_address,
      d.organization_data?.fact_address,
      d.organization_data?.city,
    );
  }
  return '';
};

/** Контактный телефон пайщика из приватных данных. */
export const getAccountPhone = (account: IAccount): string => {
  const d = account.private_account;
  if (!d) return '';
  switch (d.type) {
    case AccountTypes.individual:
      return d.individual_data?.phone?.trim() ?? '';
    case AccountTypes.entrepreneur:
      return d.entrepreneur_data?.phone?.trim() ?? '';
    case AccountTypes.organization:
      return d.organization_data?.phone?.trim() ?? '';
    default:
      return '';
  }
};

/** Email пайщика: приоритет — provider_account, запасной — приватные данные. */
export const getAccountEmail = (account: IAccount): string => {
  if (account.provider_account?.email) return account.provider_account.email;
  const d = account.private_account;
  if (!d) return '';
  switch (d.type) {
    case AccountTypes.individual:
      return d.individual_data?.email ?? '';
    case AccountTypes.entrepreneur:
      return d.entrepreneur_data?.email ?? '';
    case AccountTypes.organization:
      return d.organization_data?.email ?? '';
    default:
      return '';
  }
};

/** Человекочитаемое название типа пайщика. */
export const getAccountTypeLabel = (account: IAccount): string => {
  switch (account.private_account?.type) {
    case AccountTypes.individual:
      return t('participants.participantDetails.typeIndividual');
    case AccountTypes.entrepreneur:
      return t('participants.participantDetails.typeEntrepreneur');
    case AccountTypes.organization:
      return t('participants.participantDetails.typeOrganization');
    default:
      return '';
  }
};

/**
 * Дата из SDK передаётся строкой (ISO) или объектом Date. Приводим к входу для
 * moment без `String(date)`, который ломает парсинг на объекте Date.
 */
const asDateInput = (value: unknown): string | Date | undefined =>
  value instanceof Date || typeof value === 'string' ? value : undefined;

/** Дата в канон-формате `DD.MM.YYYY` (или `''`, если даты нет). */
export const formatAccountDay = (date?: unknown): string => {
  const input = asDateInput(date);
  if (!input) return '';
  const m = moment(input);
  return m.isValid() ? m.format('DD.MM.YYYY') : '';
};

/** Дата и время в формате `DD.MM.YYYY HH:mm` (или `''`, если даты нет). */
export const formatAccountDateTime = (date?: unknown): string => {
  const input = asDateInput(date);
  if (!input) return '';
  const m = moment(input);
  return m.isValid() ? m.format('DD.MM.YYYY HH:mm') : '';
};

/** Исходная дата вступления: приём советом либо фолбэк на on-chain регистрацию. */
export const getAccountJoinedRaw = (account: IAccount): unknown =>
  account.participant_account?.created_at || account.user_account?.registered_at;

/** Исходная дата добавления записи на узел. */
export const getAccountAddedRaw = (account: IAccount): unknown =>
  account.provider_account?.created_at;
