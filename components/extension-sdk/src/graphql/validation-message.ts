import { t } from '@coopenomics/i18n/server';

/** Параметры подстановки в текст отказа. */
export type ValidationMessageParams = Record<string, string | number | boolean | null | undefined>;

/**
 * Текст отказа `class-validator` из словаря `@coopenomics/i18n` по ключу.
 * `class-validator` вызывает функцию при каждом отказе, поэтому текст берётся
 * на языке, выбранном в момент проверки.
 */
export function validationMessage(key: string, params: ValidationMessageParams = {}) {
  return (args: { property: string; value?: unknown; constraints?: unknown[] }): string =>
    t(key, { property: args.property, value: String(args.value ?? ''), ...params });
}
