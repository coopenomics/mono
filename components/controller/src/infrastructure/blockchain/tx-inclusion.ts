import { DomainError } from '@coopenomics/extension-kit';
import { parseChainBlockTime } from './block-time.util';

/**
 * Транзакция вошла в блок — проверка по самой цепи (08.12.2026).
 *
 * Ответ узла на отправку — предварительное исполнение. Узел, который блоки не
 * производит (так устроены все узлы сети, кроме производителя), исполняет
 * каждую транзакцию от состояния последнего блока и не учитывает свои же
 * принятые, но ещё не вошедшие в блок транзакции. Опыт на стенде 5 (Spring
 * 6.0.0): восемь параллельных решений совета получили в ответе один номер 43,
 * в цепи — 43…50; из двух согласований с одним хэшем узел ответил успехом
 * обеим, производитель вторую отверг, и в цепь она не вошла. Так 08.12.2026
 * у «Горожан» вторая строка бандла выдачи получила решение 27 вместо 28.
 *
 * Поэтому успех транзакции — только её `transaction_id` в исполненных
 * транзакциях блока цепи. Поиск идёт с блока, который назвал узел (на шаг
 * раньше — с запасом), до головы цепи. Срок транзакции истёк, а её в блоках
 * нет, — цепь её уже не примет никогда: это отказ.
 */

/** Чтение цепи для проверки: голова и состав блока. */
export interface TxInclusionSource {
  /** Номер и время последнего блока. */
  head(): Promise<{ block_num: number; block_time: string | Date }>;
  /** Идентификаторы исполненных транзакций блока; `null` — блок ещё не читается. */
  executedTransactionIds(block_num: number): Promise<string[] | null>;
}

export interface TxInclusionInput {
  transaction_id: string;
  /** Блок из ответа узла. */
  from_block: number;
  /** Срок транзакции из её заголовка (время цепи, UTC). */
  expiration: string | Date;
}

export interface TxInclusionOptions {
  /** Пауза до следующего опроса головы, мс (`BLOCKCHAIN_TX_INCLUSION_POLL_MS`). */
  poll_ms: number;
  /**
   * Сколько ждать сверх срока транзакции, мс, если блоки не читаются вовсе:
   * без этого предела проверка ждала бы недоступный узел бесконечно
   * (`BLOCKCHAIN_TX_INCLUSION_GRACE_MS`).
   */
  grace_ms: number;
  /** Пауза — подменяется в тестах. */
  wait?: (ms: number) => Promise<void>;
  /** Текущее время — подменяется в тестах. */
  now?: () => number;
}

// timing: backoff — следующий блок цепи выходит раз в полсекунды, раньше опрашивать нечего
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Номер блока, в который вошла транзакция.
 *
 * @throws DomainError `BLOCKCHAIN_TRANSACTION_NOT_INCLUDED` — срок транзакции
 *   истёк, в блоках её нет: действие не выполнено.
 * @throws DomainError `BLOCKCHAIN_TRANSACTION_INCLUSION_UNKNOWN` — блоки не
 *   читались до конца срока: вошла ли транзакция, неизвестно.
 */
export async function waitTxInclusion(
  input: TxInclusionInput,
  source: TxInclusionSource,
  options: TxInclusionOptions
): Promise<number> {
  const expiration = parseChainBlockTime(input.expiration);
  // i18n-ignore: ошибка разработчика — ядро передало срок не из заголовка транзакции, пайщику не показывается
  if (!expiration) throw new Error(`Срок транзакции ${input.transaction_id} не разобран: ${String(input.expiration)}`);
  const wait = options.wait ?? sleep;
  const now = options.now ?? Date.now;
  const deadline = expiration.getTime() + options.grace_ms;
  const cursor = { next: Math.max(1, input.from_block - 1) };

  for (;;) {
    const head = await source.head();
    const found = await scanToHead(input.transaction_id.toLowerCase(), cursor, head.block_num, source);
    if (found !== null) return found;
    const headTime = parseChainBlockTime(head.block_time);
    if (cursor.next > head.block_num && headTime && headTime.getTime() > expiration.getTime()) {
      throw DomainError.conflict('BLOCKCHAIN_TRANSACTION_NOT_INCLUDED', { transaction_id: input.transaction_id });
    }
    if (now() > deadline) {
      throw DomainError.serviceUnavailable('BLOCKCHAIN_TRANSACTION_INCLUSION_UNKNOWN', { transaction_id: input.transaction_id });
    }
    await wait(options.poll_ms);
  }
}

/**
 * Читает блоки от `cursor.next` до головы и сдвигает курсор: каждый блок
 * читается один раз. Блок не читается — обход останавливается на нём и
 * продолжится со следующего опроса.
 */
async function scanToHead(id: string, cursor: { next: number }, head: number, source: TxInclusionSource): Promise<number | null> {
  while (cursor.next <= head) {
    const ids = await source.executedTransactionIds(cursor.next);
    if (ids === null) return null;
    if (ids.some((tx) => tx.toLowerCase() === id)) return cursor.next;
    cursor.next += 1;
  }
  return null;
}

/** Исход транзакции в блоке цепи (поле `status` ответа `get_block`). */
export enum BlockTransactionStatus {
  EXECUTED = 'executed',
  SOFT_FAIL = 'soft_fail',
  HARD_FAIL = 'hard_fail',
  DELAYED = 'delayed',
  EXPIRED = 'expired',
}

/** Транзакция блока из ответа `get_block`: проверка читает только исход и идентификатор. */
export interface RawBlockTransaction {
  status?: BlockTransactionStatus;
  trx?: string | { id?: string };
}

/** Блок из ответа `get_block` без разбора типов: проверка читает только состав транзакций. */
export interface RawBlock {
  transactions?: RawBlockTransaction[];
}

/** Идентификаторы исполненных транзакций из ответа `get_block`. */
export function executedIdsOfBlock(block: RawBlock | null | undefined): string[] {
  const ids: string[] = [];
  for (const tx of block?.transactions ?? []) {
    if (tx.status !== undefined && tx.status !== BlockTransactionStatus.EXECUTED) continue;
    const id = typeof tx.trx === 'string' ? tx.trx : tx.trx?.id;
    if (id) ids.push(String(id));
  }
  return ids;
}
