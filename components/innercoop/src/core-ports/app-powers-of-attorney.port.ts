/**
 * Реестр доверенностей кооператива для приложений каталога (решение владельца
 * 03.12.2026, вынос «Кооперативного участка», 487-43).
 *
 * Реестр и сквозной номер ведёт ядро. Приложение, которое выдаёт доверенности
 * своего типа, слушает подписи своего контракта и сообщает ядру: держатель
 * подписал доверенность, встречная подпись поставлена или получен отказ.
 * Приложение работает только с типами своего пакета — пакет вызова ядро берёт
 * из заявки приложения, не из аргументов.
 *
 * Удалённый порт приложений — `powersOfAttorney` (методы `nextNumber`,
 * `register`, `resolve`, `list`).
 */
import type { InnerPowerOfAttorneyType } from '../cross-plugin-ports/powers-of-attorney.port';

/** Подписанный документ в данных действия цепи: мета записана строкой JSON. */
export interface InnerChainSignedDocument {
  hash?: string;
  meta?: string | Record<string, unknown>;
  signatures?: unknown[];
}

/** Доверенность, которую приложение сообщает ядру по событию подписи держателем. */
export interface InnerAppPowerOfAttorneyRegistration {
  type: InnerPowerOfAttorneyType;
  braname: string;
  holder: string;
  /** Подписанный документ доверенности из данных действия цепи. Номер, протокол и срок — в его мете. */
  document: InnerChainSignedDocument;
  /** Хэш заявки, к которой приложена доверенность; по нему ядро находит доверенность при встречной подписи. */
  source_hash?: string | null;
  /** Название участка для писем о продлении. */
  subject_title?: string;
  /** Время блока подписи, ISO 8601. */
  signed_at: string;
}

/** Встречная подпись или отказ, о которых приложение сообщает ядру. */
export interface InnerAppPowerOfAttorneyResolution {
  /** По хэшу документа доверенности либо по хэшу заявки. */
  by: 'document' | 'source';
  hash: string;
  status: 'active' | 'declined';
  /** Документ со встречной подписью; при отказе — null. */
  countersigned?: object | null;
  /** Время блока, ISO 8601. */
  at: string;
}

/** Отбор приложением своих доверенностей. */
export interface InnerAppPowerOfAttorneyFilter {
  braname?: string;
  holder?: string;
  type?: InnerPowerOfAttorneyType;
}

/** Строка реестра для приложения. Даты — строкой. */
export interface InnerAppPowerOfAttorneyRow {
  id: number;
  coopname: string;
  number: number;
  type: InnerPowerOfAttorneyType;
  registry_id: number;
  source: string;
  braname: string;
  subject_title: string;
  holder: string;
  document_hash: string;
  source_hash: string | null;
  document: Record<string, unknown>;
  countersigned: Record<string, unknown> | null;
  protocol_number: string;
  protocol_date: string;
  /** Дата выдачи, YYYY-MM-DD. */
  issued_at: string;
  /** Последний день срока, YYYY-MM-DD. */
  valid_until: string;
  /** Записанное состояние: pending | active | declined. «Срок истёк» вычисляется по `valid_until`. */
  status: 'pending' | 'active' | 'declined';
  signed_at: string;
  resolved_at: string | null;
}

export interface IAppPowersOfAttorneyPort {
  /** Следующий сквозной номер — приложение вписывает его в документ при генерации. */
  nextNumber(packageId: string, coopname: string): Promise<number>;
  /** Записывает доверенность; повтор той же доверенности ничего не меняет. Возвращает номер. */
  register(packageId: string, coopname: string, input: InnerAppPowerOfAttorneyRegistration): Promise<number>;
  /** Встречная подпись или отказ; число изменённых строк. */
  resolve(packageId: string, input: InnerAppPowerOfAttorneyResolution): Promise<number>;
  /** Свои доверенности приложения — новые первыми. */
  list(
    packageId: string,
    coopname: string,
    filter?: InnerAppPowerOfAttorneyFilter,
    limit?: number,
    offset?: number
  ): Promise<{ rows: InnerAppPowerOfAttorneyRow[]; total: number }>;
}

export const APP_POWERS_OF_ATTORNEY_PORT = Symbol.for('Innercoop.CorePort.AppPowersOfAttorney');
