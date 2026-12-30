import { IntercoopError, IntercoopErrorCode } from '../errors/intercoop-error-codes';

/**
 * Нормализованный перечень запрещённых ключей анкетных и персональных данных
 * пайщиков-физлиц (FR35, NFR10, 152-ФЗ).
 *
 * Любой межузловой конверт (репликация, резерв, команды, клиринг) обязан
 * проходить рекурсивную проверку `assertNoPersonalData(payload)` до подписи и
 * отправки. Допустимы только обезличенные идентификаторы узлов, публичные
 * ключи, криптографические подписи, хэши документов и публичные реквизиты
 * юридического лица кооператива (в специально выделенных полях discovery).
 */
export const FORBIDDEN_PII_KEYS: ReadonlySet<string> = new Set([
  // ФИО и персональные имена
  'first_name',
  'last_name',
  'middle_name',
  'patronymic',
  'full_name',
  'fio',
  'surname',
  'given_name',
  'family_name',

  // Дата и место рождения
  'birthdate',
  'birth_date',
  'date_of_birth',
  'birthday',
  'dob',
  'birth_place',
  'place_of_birth',

  // Паспортные данные и удостоверения личности
  'passport',
  'passport_data',
  'passport_series',
  'passport_number',
  'passport_issued_by',
  'passport_issued_at',
  'passport_issue_date',
  'passport_code',
  'passport_department_code',
  'document_series',
  'document_number',
  'identity_document',
  'snils',
  'personal_inn',
  'taxpayer_id',

  // Контакты физлица
  'phone',
  'phone_number',
  'mobile',
  'mobile_phone',
  'telephone',
  'email',
  'e_mail',
  'personal_email',

  // Адреса проживания и регистрации физлица
  'full_address',
  'home_address',
  'residence_address',
  'registration_address',
  'residential_address',
  'factual_address',
  'fact_address',
  'actual_address',
  'legal_address',
  'postal_address',
  'personal_address',

  // Платёжные и анкетные блоки физлица
  'card_number',
  'bank_card',
  'bank_account',
  'account_number',
  'settlement_account',
  'correspondent_account',
  'bik',
  'kpp',
  'individual_data',
  'entrepreneur_data',
  'personal_data',
  'person_data',
  'citizenship',
  'gender',
  'sex',
]);

/** Преобразует camelCase / PascalCase / kebab-case / пробелы в нормализованный snake_case. */
function normalizeKey(key: string): string {
  return key
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

export interface FindPersonalDataOptions {
  /** Защита от аномально глубоких структур; по умолчанию 32 уровня. */
  maxDepth?: number;
}

/**
 * Рекурсивно ищет запрещённые ключи анкетных ПДн в объекте/массиве и
 * возвращает список путей до каждого обнаруженного поля (например
 * `payload.buyer.passport_number`).
 */
export function findPersonalDataPaths(
  payload: unknown,
  options?: FindPersonalDataOptions,
): string[] {
  const maxDepth = options?.maxDepth ?? 32;
  const violations: string[] = [];
  const seen = new WeakSet<object>();

  const walk = (node: unknown, path: string, depth: number): void => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (depth > maxDepth) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Превышена допустимая глубина вложенности конверта (${maxDepth})`,
        { retryable: false, params: { path, maxDepth } },
      );
    }
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        walk(node[i], `${path}[${i}]`, depth + 1);
      }
      return;
    }

    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      const nextPath = path ? `${path}.${key}` : key;
      if (FORBIDDEN_PII_KEYS.has(normalizeKey(key))) {
        violations.push(nextPath);
      }
      walk(value, nextPath, depth + 1);
    }
  };

  walk(payload, '', 0);
  return violations;
}

/**
 * Проверяет, что объект не содержит анкетных полей ПДн пайщиков-физлиц.
 *
 * @throws IntercoopError (`INTERCOOP_PERSONAL_DATA_FORBIDDEN`) при обнаружении
 *   хотя бы одного запрещённого поля на любом уровне вложенности.
 */
export function assertNoPersonalData(payload: unknown, context?: string): void {
  const paths = findPersonalDataPaths(payload);
  if (paths.length > 0) {
    const scope = context ? ` (${context})` : '';
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN,
      `Обнаружены запрещённые анкетные поля персональных данных${scope}: ${paths.join(', ')}`,
      {
        retryable: false,
        params: { paths, ...(context ? { context } : {}) },
      },
    );
  }
}
