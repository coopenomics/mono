import type { InnerPowerOfAttorneyType } from '@coopenomics/innercoop';
import type { PowerOfAttorneyRow } from '../power-of-attorney';

/** Новая доверенность: её подписал держатель, встречной подписи ещё нет. */
export interface NewPowerOfAttorney {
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
  document: object;
  protocol_number: string;
  protocol_date: string;
  issued_at: string;
  valid_until: string;
  signed_at: Date;
}

/** Отбор реестра доверенностей. */
export interface PowerOfAttorneyListFilter {
  coopname: string;
  braname?: string;
  holder?: string;
  type?: InnerPowerOfAttorneyType;
  /** Только типы из перечня — так приложение читает свои доверенности. */
  types?: InnerPowerOfAttorneyType[];
}

/** Итог встречной подписи: доверенность действует либо отклонена. */
export type PowerOfAttorneyResolution = 'active' | 'declined';

/**
 * Реестр доверенностей кооператива. Строки пишут приложения через порт
 * `powersOfAttorney`; состояние «срок истёк» не хранится — его даёт `valid_until`.
 */
export interface PowerOfAttorneyRepository {
  /** Следующий сквозной номер доверенности в кооперативе. */
  nextNumber(coopname: string): Promise<number>;
  /** Записывает доверенность; повтор той же доверенности ничего не меняет. */
  insertPending(row: NewPowerOfAttorney): Promise<void>;
  /** Встречная подпись или отказ по хэшу документа доверенности. */
  resolveByDocument(
    types: InnerPowerOfAttorneyType[],
    documentHash: string,
    status: PowerOfAttorneyResolution,
    countersigned: object | null,
    at: Date
  ): Promise<number>;
  /** Встречная подпись или отказ по хэшу заявки, к которой приложена доверенность. */
  resolveBySource(
    types: InnerPowerOfAttorneyType[],
    sourceHash: string,
    status: PowerOfAttorneyResolution,
    countersigned: object | null,
    at: Date
  ): Promise<number>;
  /** Реестр с отбором и страницами — новые первыми. */
  list(filter: PowerOfAttorneyListFilter, limit: number, offset: number): Promise<{ rows: PowerOfAttorneyRow[]; total: number }>;
  /** Последняя встречно подписанная доверенность на каждую пару «участок — держатель — тип». */
  latestActive(coopname: string): Promise<PowerOfAttorneyRow[]>;
  /** Ожидает ли встречной подписи более новая доверенность держателя (продление подано). */
  hasPendingNewer(row: PowerOfAttorneyRow): Promise<boolean>;
  markRenewalNotified(id: number, at: Date): Promise<void>;
}

export const POWER_OF_ATTORNEY_REPOSITORY = Symbol('PowerOfAttorneyRepository');
