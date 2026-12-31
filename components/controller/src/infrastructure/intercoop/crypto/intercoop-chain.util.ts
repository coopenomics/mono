import { chainErrorCode } from '@coopenomics/extension-kit';
import {
  assertNoPersonalData,
  IntercoopError,
  IntercoopErrorCode,
} from '@coopenomics/intercoop';

const KNOWN_INTERCOOP_CODES: ReadonlySet<string> = new Set(Object.values(IntercoopErrorCode));

export interface StrictZodSchema<T> {
  safeParse(value: unknown):
    | { success: true; data: T }
    | { success: false; error: { issues: Array<{ message?: string; path?: Array<string | number> }> } };
}

/**
 * Общая валидация входящего JSON-конверта протокола `intercoop` v1:
 * сначала проверяет отсутствие анкетных ПДн (`assertNoPersonalData`),
 * затем разбирает строгую `.strict()` Zod-схему.
 */
export function parseStrictIntercoopPayload<T>(
  schema: StrictZodSchema<T>,
  raw: unknown,
  context: string,
): T {
  assertNoPersonalData(raw, context);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path && issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
      `Invalid payload (${context}): ${path}${issue?.message ?? 'schema mismatch'}`,
      { retryable: false },
    );
  }
  return parsed.data;
}

/**
 * Преобразует отказ смарт-контракта `intercoop` (`INTERCOOP_<КОД>: текст`) в
 * типизированный `IntercoopError` по коду из `chainErrorCode` (без сравнения по тексту).
 */
export function mapChainErrorToIntercoopError(
  error: unknown,
  fallbackMessage: string,
): IntercoopError {
  if (error instanceof IntercoopError) return error;
  const code = chainErrorCode(error);
  const rawMessage = error instanceof Error ? error.message : String(error);
  if (code && KNOWN_INTERCOOP_CODES.has(code)) {
    return new IntercoopError(code as IntercoopErrorCode, rawMessage || fallbackMessage, {
      retryable: false,
    });
  }
  return new IntercoopError(
    IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
    `${fallbackMessage}: ${rawMessage}`,
    { retryable: true },
  );
}
