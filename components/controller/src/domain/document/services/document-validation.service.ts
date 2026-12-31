import { createHash } from 'node:crypto';
import { Injectable, Inject, Logger } from '@nestjs/common';
import canonicalize from 'canonicalize';
import { DOCUMENT_REPOSITORY, DocumentRepository } from '../repository/document.repository';
import type { ISignedDocument } from '@coopenomics/innercoop';
import { Classes } from '@coopenomics/sdk';
import { t } from '~/i18n';

export const DOCUMENT_VALIDATION_SERVICE = Symbol('DocumentValidationService');

/**
 * Результат валидации одного документа
 */
export interface IDocumentValidationResult {
  /** Идентификатор документа (например, wallet_agreement) */
  id: string | number;
  /** Валиден ли документ */
  is_valid: boolean;
  /** Сообщение об ошибке (если есть) */
  error_message?: string;
  /** Найден ли оригинал в базе */
  original_found: boolean;
  /** Совпадают ли хеши */
  hash_matches: boolean;
  /** Валидны ли подписи */
  signatures_valid: boolean;
}

/**
 * Документ для валидации
 */
export interface IDocumentToValidate {
  /** Идентификатор документа */
  id: string;
  /** Подписанный документ */
  document: ISignedDocument;
}

/**
 * Сервис валидации документов
 * Обеспечивает централизованную проверку подписанных документов с оригиналами в базе
 */
@Injectable()
export class DocumentValidationService {
  private readonly logger = new Logger(DocumentValidationService.name);
  private readonly EMPTY_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

  constructor(@Inject(DOCUMENT_REPOSITORY) private readonly documentRepository: DocumentRepository) {}

  /**
   * Полная валидация подписанного документа
   * Включает проверку подписей и сверку с оригиналом в базе
   * @param id - идентификатор документа
   * @param signedDoc - подписанный документ
   * @returns результат валидации
   */
  async validateSignedDocument(id: string, signedDoc: ISignedDocument): Promise<IDocumentValidationResult> {
    const result: IDocumentValidationResult = {
      id,
      is_valid: false,
      original_found: false,
      hash_matches: false,
      signatures_valid: false,
    };

    try {
      // 1. Проверяем подписи через SDK и привязку каждого signed_hash к hash + signed_at документа
      result.signatures_valid = this.verifySignatures(signedDoc) && this.verifySignatureHashes(signedDoc);
      if (!result.signatures_valid) {
        result.error_message = t('document.documentValidation.invalidSignatures', { id });
        this.logger.warn(result.error_message);
        return result;
      }

      // 2. Проверяем структуру документа через SDK
      const isStructureValid = Classes.Document.validateDocument(signedDoc);
      if (!isStructureValid) {
        result.error_message = t('document.documentValidation.structureInvalid', { id });
        this.logger.warn(result.error_message);
        return result;
      }

      // 3. Сверяем с оригиналом в базе (doc_hash, meta_hash, hash)
      const hashCheckResult = await this.verifyDocumentHash(signedDoc);
      result.original_found = hashCheckResult.found;
      result.hash_matches = hashCheckResult.matches;

      if (!result.original_found) {
        result.error_message = t('document.documentValidation.originalNotFound', { id });
        this.logger.warn(result.error_message);
        return result;
      }

      if (!result.hash_matches) {
        result.error_message = t('document.documentValidation.hashMismatch', { id });
        this.logger.warn(result.error_message);
        return result;
      }

      // Все проверки пройдены
      result.is_valid = true;
      return result;
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : t('document.documentValidation.unknownError');
      result.error_message = t('document.documentValidation.validationErrorWithMessage', { id, errorMessage });
      this.logger.error(result.error_message);
      return result;
    }
  }

  /**
   * Проверка подписей документа
   * @param signedDoc - подписанный документ
   * @returns true если все подписи валидны
   */
  verifySignatures(signedDoc: ISignedDocument): boolean {
    if (!signedDoc.signatures || signedDoc.signatures.length === 0) {
      return false;
    }

    for (const signature of signedDoc.signatures) {
      const isValid = Classes.Document.validateSignature(signature);
      if (!isValid) {
        return false;
      }
    }

    return true;
  }

  /**
   * Проверка привязки каждой подписи к данному документу:
   * `signed_hash` обязан совпадать с `sha256(hash.toLowerCase() + signed_at)`.
   * Иначе к документу можно подставить криптографически верную подпись от другого документа.
   */
  verifySignatureHashes(signedDoc: ISignedDocument): boolean {
    if (!signedDoc.hash || !signedDoc.signatures || signedDoc.signatures.length === 0) {
      return false;
    }
    const baseHash = String(signedDoc.hash).toLowerCase();
    for (const signature of signedDoc.signatures) {
      if (!signature.signed_at || !signature.signed_hash) {
        return false;
      }
      const expected = createHash('sha256').update(baseHash + String(signature.signed_at)).digest('hex');
      if (expected.toUpperCase() !== String(signature.signed_hash).toUpperCase()) {
        return false;
      }
    }
    return true;
  }

  /**
   * Сверка подписанного документа с оригинальным черновиком в базе:
   * извлекает точную версию по (doc_hash, block_num, meta) и проверяет
   * совпадение doc_hash, meta_hash и общего hash (без учёта регистра hex).
   */
  async verifyDocumentHash(signedDoc: ISignedDocument): Promise<{ found: boolean; matches: boolean }> {
    const { doc_hash } = signedDoc;

    // Пустой хеш — документ не сохранён в базе.
    if (!doc_hash || doc_hash.toUpperCase() === this.EMPTY_HASH) {
      return { found: false, matches: false };
    }

    // Точная версия черновика по (doc_hash, block_num, meta), как в DocumentAggregator.
    const blockNum = typeof signedDoc.meta?.block_num === 'number' ? signedDoc.meta.block_num : undefined;
    const original = await this.documentRepository.findByHash(doc_hash, blockNum, signedDoc.meta);

    if (!original) {
      return { found: false, matches: false };
    }

    const docHashMatches = original.hash.toUpperCase() === doc_hash.toUpperCase();
    if (!docHashMatches) {
      return { found: true, matches: false };
    }

    const effectiveVersion = signedDoc.version || '1.0.0';

    // Сверяем переданную клиентом meta с подписанным meta_hash: иначе подменённая
    // meta при сохранённых хэшах прошла бы сверку по оригиналу из базы.
    let serializedSignedMeta: string;
    try {
      serializedSignedMeta = Classes.serializeDocumentMeta(signedDoc.meta, effectiveVersion);
    } catch {
      return { found: true, matches: false };
    }
    const signedMetaHash = createHash('sha256').update(serializedSignedMeta, 'utf8').digest('hex');
    if (signedMetaHash.toUpperCase() !== String(signedDoc.meta_hash ?? '').toUpperCase()) {
      return { found: true, matches: false };
    }

    const unsigned = await Classes.Document.createUnsignedDocument(original as any, effectiveVersion);
    const metaHashMatches = unsigned.meta_hash.toUpperCase() === String(signedDoc.meta_hash ?? '').toUpperCase();
    const overallHashMatches = unsigned.hash.toUpperCase() === String(signedDoc.hash ?? '').toUpperCase();

    if (metaHashMatches && overallHashMatches) {
      return { found: true, matches: true };
    }

    // Безопасная ветка для легаси-документов 1.0.0: jsonb в PostgreSQL меняет
    // порядок ключей meta, поэтому сверяем каноническое равенство meta и пересчитываем
    // hash от исходного подписанного meta_hash (уже сверенного с signedDoc.meta выше).
    if (effectiveVersion === '1.0.0' && signedDoc.meta && original.meta) {
      const signedCanon = canonicalize(signedDoc.meta);
      const originalCanon = canonicalize(original.meta);
      if (signedCanon !== undefined && signedCanon === originalCanon) {
        const legacyHash = createHash('sha256').update(signedMetaHash + original.hash).digest('hex');
        const matches = legacyHash.toUpperCase() === String(signedDoc.hash ?? '').toUpperCase();
        return { found: true, matches };
      }
    }

    return { found: true, matches: false };
  }

  /**
   * Пакетная валидация документов для регистрации
   * @param documents - массив документов для валидации
   * @returns массив результатов валидации
   */
  async validateRegistrationDocuments(documents: IDocumentToValidate[]): Promise<IDocumentValidationResult[]> {
    this.logger.log(`Начало валидации ${documents.length} документов`);

    const results = await Promise.all(documents.map((doc) => this.validateSignedDocument(doc.id, doc.document)));

    // Проверяем, все ли документы валидны
    const invalidDocs = results.filter((r) => !r.is_valid);
    if (invalidDocs.length > 0) {
      const errors = invalidDocs.map((r) => r.error_message).join('; ');
      this.logger.error(`Найдены невалидные документы: ${errors}`);
    } else {
      this.logger.log(`Все ${documents.length} документов прошли валидацию`);
    }

    return results;
  }

  /**
   * Проверяет, все ли документы в массиве валидны
   * @param results - результаты валидации
   * @returns true если все документы валидны
   */
  allDocumentsValid(results: IDocumentValidationResult[]): boolean {
    return results.every((r) => r.is_valid);
  }

  /**
   * Получить сообщения об ошибках из результатов валидации
   * @param results - результаты валидации
   * @returns массив сообщений об ошибках
   */
  getErrorMessages(results: IDocumentValidationResult[]): string[] {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    return results.filter((r) => !r.is_valid && r.error_message).map((r) => r.error_message!);
  }
}
