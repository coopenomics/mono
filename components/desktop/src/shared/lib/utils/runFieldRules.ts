import moment from './dates/moment';
import { t } from 'src/shared/i18n';

export type FieldRule<T = any> = (val: T) => boolean | string;

/**
 * Проверяет массив правил валидации поля (`true | string`) и возвращает
 * текст первой ошибки либо `undefined`, если значение корректно.
 * Нужен для передачи ошибок в канонный `BaseInput(:error)` без сырого `q-input`.
 */
export function runFieldRules<T>(val: T, rules: FieldRule<T>[]): string | undefined {
  for (const rule of rules) {
    const result = rule(val);
    if (typeof result === 'string') return result;
    if (result === false) return t('validation.required');
  }
  return undefined;
}

/** Проверка даты в формате `YYYY/MM/DD`, принятом в анкетах пайщиков. */
export function validSlashDate(val: unknown): true | string {
  if (typeof val !== 'string' || !/^\d{4}\/\d{2}\/\d{2}$/.test(val)) {
    return t('validation.required');
  }
  return moment(val, 'YYYY/MM/DD', true).isValid() || t('validation.required');
}
