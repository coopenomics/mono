import type { ISignedDocument } from './signed-document.port';

/**
 * Реестр документов кооператива: сгенерировать документ по шаблону, найти его
 * по хэшу, собрать агрегат вокруг подписанного документа, сохранить приватную
 * часть.
 *
 * Расширения ходили за этим прямо в `DocumentInteractor`, `DocumentDomainService`
 * и `DocumentAggregationService` ядра — 41 вызов. Порт закрывает ровно те четыре
 * операции, которые они зовут; всё остальное поведение этих сервисов остаётся
 * внутренним делом ядра.
 */

/**
 * Данные документа. Обязательны только реестровый номер шаблона и то, для кого
 * документ; остальные поля зависят от шаблона, поэтому форма открытая — ровно
 * как в цепи.
 */
export interface InnerGenerateDocumentData {
  /** Номер шаблона в реестре документов платформы. */
  registry_id: number;
  coopname: string;
  username: string;
  /**
   * Приватная часть документа. Хранится вне цепи, наружу публикуется только её
   * хэш — см. `doc_data_hash`.
   */
  doc_data?: Record<string, unknown>;
  doc_data_hash?: string;
  [key: string]: any;
}

/**
 * Запрос на генерацию — конверт из данных и опций.
 *
 * Конверт, а не два аргумента: именно так операция вызывалась в ядре и так её
 * зовут все 36 мест в расширениях. Контракт подстроен под сложившийся вызов
 * сознательно — переписывать тела вызовов ради формы аргументов значило бы
 * рисковать без выигрыша.
 */
export interface InnerGenerateDocumentRequest {
  data: InnerGenerateDocumentData;
  options?: InnerGenerateDocumentOptions;
}

export interface InnerGenerateDocumentOptions {
  /** Не сохранять сгенерированный документ — нужен только предпросмотр. */
  skip_save?: boolean;
  lang?: string;
}

/** Готовый документ: человекочитаемый вид, хэш для подписи и PDF в base64. */
export interface InnerGeneratedDocument {
  full_title: string;
  html: string;
  hash: string;
  meta: Record<string, any>;
  /** PDF, закодированный base64. */
  binary: string;
}

/**
 * Подписанный документ вместе с его исходником, если тот сохранён.
 * `rawDocument` пуст, когда документ подписан, но в реестре его уже нет.
 */
export interface InnerDocumentAggregate {
  hash: string;
  document: ISignedDocument & Record<string, any>;
  rawDocument?: InnerGeneratedDocument;
}

export interface InnerDocumentPeerRef {
  /** 64-символьный hex `chain_id` подсети COOPOS партнёра. */
  chain_id: string;
  /** Имя аккаунта кооператива-партнёра в его подсети. */
  account: string;
  /** Необязательный базовый URL узла партнёра; по умолчанию берётся из активной связи. */
  endpoint_url?: string;
}

/**
 * Полный content-addressed комплект документа, полученный от кооператива-партнёра
 * по замороженному маршруту `GET /intercoop/documents/:hash` (FR33, NFR18).
 */
export interface InnerPeerDocumentBundle {
  /** Версия формата Фабрики подписей (`1.x` или `2.x`). */
  format_version: string;
  doc_hash: string;
  meta: Record<string, unknown>;
  html_base64?: string;
  sig_file_base64?: string;
  pdf_base64?: string;
  signatures: Array<Record<string, unknown>>;
}

/** Параметры серверного удостоверения документа ключом кооператива (FR34, NFR18). */
export interface InnerCountersignOptions {
  /** Разрешение ключа кооператива (по умолчанию `active` или `intercoop`). */
  permission?: string;
  /** Дополнительная метаинформация к подписи кооператива. */
  meta?: Record<string, unknown>;
  /** Ожидаемые подписанты документа, чьи подписи проверяются до удостоверения. */
  expected_signers?: string[];
}

/** Итог серверного удостоверения документа ключом кооператива. */
export interface InnerCountersignedDocument {
  doc_hash: string;
  signer: string;
  public_key: string;
  signature: string;
  signed_at: string;
  signed_hash: string;
}

export interface IDocumentPort {
  /** Сгенерировать документ по шаблону реестра. */
  generate(request: InnerGenerateDocumentRequest): Promise<InnerGeneratedDocument>;

  /** Найти ранее сгенерированный документ. `null` — документа нет в реестре. */
  getByHash(hash: string): Promise<InnerGeneratedDocument | null>;

  /** Собрать агрегат вокруг подписанного документа. `null` — исходник не найден. */
  buildAggregate(signedDocument: ISignedDocument): Promise<InnerDocumentAggregate | null>;

  /**
   * Сохранить приватную часть документа вне цепи и получить её хэш.
   * В цепь уходит только хэш.
   */
  saveData(payload: Record<string, unknown>, registryId: number): Promise<{ hash: string }>;

  /**
   * Проверить подписанный документ: нашёлся ли оригинал, сошлись ли хэши,
   * верны ли подписи. Разбор по составляющим нужен, чтобы отказ можно было
   * объяснить пайщику — «документ подменён» и «подпись не та» это разные
   * разговоры.
   */
  validateSigned(id: string, signedDocument: ISignedDocument): Promise<InnerDocumentValidation>;

  /**
   * Загрузить полный комплект подписанного документа у кооператива-партнёра по
   * хэшу, проверить соответствие хэша и подписей и сохранить в хранилище узла
   * бессрочно (Федерация v4.0, FR33, FR39, NFR18 — строго необязательный метод).
   */
  fetchFromPeer?(peer: InnerDocumentPeerRef, docHash: string): Promise<InnerPeerDocumentBundle>;

  /**
   * Дописать серверную подпись кооператива (ч. 5 ст. 12 63-ФЗ) ключом узла
   * без передачи приватного ключа приложению (Федерация v4.0, FR34, FR39, NFR18 —
   * строго необязательный метод).
   */
  countersignAsCoop?(docHash: string, options?: InnerCountersignOptions): Promise<InnerCountersignedDocument>;
}

/** Итог проверки подписанного документа. */
export interface InnerDocumentValidation {
  /** Что проверяли — идентификатор документа в вызывающем коде. */
  id: string | number;
  is_valid: boolean;
  /** Почему документ отвергнут; у принятого отсутствует. */
  error_message?: string;
  /** Нашёлся ли оригинал в реестре. */
  original_found: boolean;
  /** Совпал ли хэш присланного документа с оригиналом. */
  hash_matches: boolean;
  signatures_valid: boolean;
}

// ─── DI-токен ──────────────────────────────────────────────────────────────────
/**
 * Реестр документов кооператива. Провайдер — ядро.
 * Реализацию подставляет composition root (`InnercoopBridgeModule`).
 */
export const DOCUMENT_PORT = Symbol.for('Innercoop.CorePort.Document');
