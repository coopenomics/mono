import { DomainError, type DomainErrorParams } from './domain-error';

const ASSERT_PREFIX = /assertion failure with message: (.+?)(?:\n|$)/;
const CODED = /^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+):\s*(.*)$/s;
/** Сбой кодирования действия по ABI: `Encoding error at root<fundprog>.amount<asset>: …`. */
const ENCODING = /^Encoding error at root<[^>]*>((?:\.[^.<:]+<[^>]*>)*):/;

/**
 * Разбор отказа контракта. Контракт пишет причину как `КОД: текст`
 * (`GATEWAY_OUTCOME_NOT_FOUND: Объект возврата не существует…`); старые
 * отказы — одним текстом, без кода.
 */
export function parseChainAssert(message: string): { code?: string; text: string } {
  const assert = message.match(ASSERT_PREFIX);
  const body = (assert ? assert[1] : message).trim();
  const coded = body.match(CODED);
  return coded ? { code: coded[1], text: coded[2].trim() } : { text: body };
}

/** Код отказа ядра: `CHAIN_ASSERT`, `BRANCH_NOT_FOUND`, `MARKET_…`. */
const REFUSAL_CODE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;

/**
 * Отказ ядра, полученный приложением каталога по порту (`CorePortError`
 * extension-sdk): код, параметры и HTTP-статус ответа ядра. Узнаётся по форме —
 * каркас от SDK не зависит. Только отказ (статус 4xx): сбой ядра или сети
 * остаётся сбоем.
 *
 * Без перевода отказ цепи, который ядро уже разобрало (`CHAIN_ASSERT`,
 * `GATEWAY_OUTCOME_NOT_FOUND`), приложение переписывало в `CHAIN_ERROR` и терял
 * код контракта (Blackbox 05.12.2026, «Стол заказов» — mkt.order.break.02).
 */
export function portRefusalOf(error: unknown): DomainError | null {
  if (!error || typeof error !== 'object' || error instanceof DomainError) return null;
  const { code, status, params, message } = error as { code?: unknown; status?: unknown; params?: unknown; message?: unknown };
  if (typeof code !== 'string' || !REFUSAL_CODE.test(code)) return null;
  if (typeof status !== 'number' || status < 400 || status >= 500) return null;
  const known = (params && typeof params === 'object' ? params : {}) as DomainErrorParams;
  const text = typeof known.message === 'string' ? known.message : typeof message === 'string' ? message : undefined;
  return new DomainError(code, text === undefined ? { ...known } : { ...known, message: text }, status);
}

/**
 * Код отказа контракта — из DomainError, в который отказ уже превращён,
 * или из сырой ошибки цепи. Отказ без кода — undefined. Сравнивать отказы
 * контракта — по этому коду, а не по тексту: текст переводится и правится.
 */
export function chainErrorCode(error: unknown): string | undefined {
  error = portRefusalOf(error) ?? error;
  if (error instanceof DomainError) {
    if (error.code !== 'CHAIN_ASSERT' && error.code !== 'CHAIN_ERROR') return error.code; // enum-literal: код DomainError — ключ словаря отказов, строка протокола ошибок
    return typeof error.params.message === 'string' ? parseChainAssert(error.params.message).code : undefined;
  }
  const raw = (error as { message?: string })?.message ?? String(error);
  return parseChainAssert(raw).code;
}

/**
 * Отказ контракта (`eosio::check`) как отказ с кодом; иной сбой цепи — null.
 *
 * Отказ контракта — ответ на действие пайщика, а не сбой сервера. Клиент цепи
 * (@wharfkit/session) превращает его в простой Error, и без перевода он уходил
 * ответом 500 без кода — в журнал ошибок как поломка (C28-80). Переводит
 * единственная отправка в цепь, поэтому код получают все мутации сразу.
 */
export function chainRefusalOf(error: unknown): DomainError | null {
  if (error instanceof DomainError) return error;
  const portRefusal = portRefusalOf(error);
  if (portRefusal) return portRefusal;
  const raw: string = (error as { message?: string })?.message ?? String(error);
  // Значение, которое не укладывается в тип поля действия (сумма без
  // символа, текст вместо числа), — неверный ввод, до цепи оно не доходит.
  const encoding = raw.match(ENCODING);
  if (encoding) {
    const field = encoding[1].split('.').filter(Boolean).map((part) => part.replace(/<[^>]*>$/, '')).join('.');
    return DomainError.badRequest('CHAIN_ACTION_ARGUMENT_INVALID', { field });
  }
  if (!ASSERT_PREFIX.test(raw)) return null;
  const { code, text } = parseChainAssert(raw);
  return DomainError.badRequest(code ?? 'CHAIN_ASSERT', { message: text });
}

/**
 * Пробросить отказ цепи человеку.
 *
 * `eosio::check` возвращает сообщение обёрнутым в `assertion failure with
 * message: ...`; пайщику нужна причина, а не обёртка виртуальной машины.
 * Живёт в каркасе, потому что в цепь ходит не одно расширение: вторая копия
 * этой чистки разошлась бы с первой на первом же новом формате ошибки.
 *
 * Отказ с кодом (`КОД: текст`) уходит с этим кодом, текст — из словаря,
 * а без записи в словаре — текст контракта. Отказ без кода — `CHAIN_ASSERT`,
 * прочий сбой цепи — `CHAIN_ERROR`, текст — параметром `message`.
 */
export function rethrowChainError(error: unknown): never {
  // Отказ, уже переведённый отправкой в цепь, уходит как есть.
  if (error instanceof DomainError) throw error;
  // Отказ ядра по порту (приложение каталога) — с кодом ядра.
  const portRefusal = portRefusalOf(error);
  if (portRefusal) throw portRefusal;
  const raw: string = (error as { message?: string })?.message ?? String(error);
  const match = raw.match(ASSERT_PREFIX);
  if (!match) throw DomainError.badRequest('CHAIN_ERROR', { message: raw });
  const { code, text } = parseChainAssert(raw);
  throw DomainError.badRequest(code ?? 'CHAIN_ASSERT', { message: text });
}
