import { Inject, Injectable } from '@nestjs/common';
import { DOCUMENT_REPOSITORY, DocumentRepository } from '../repository/document.repository';
import { DocumentDomainAggregate } from '../aggregates/document-domain.aggregate';
import { DocumentDomainEntity } from '../entity/document-domain.entity';
import { AccountDomainService, ACCOUNT_DOMAIN_SERVICE } from '~/domain/account/services/account-domain.service';

import {
  IExtendedSignedDocument,
  IExtendedSignatureInfo,
} from '../interfaces/extended-signed-document-domain.interface';
import type { ISignedDocument } from '@coopenomics/innercoop';
import { Classes } from '@coopenomics/sdk';
import {
  UserCertificateDomainService,
  USER_CERTIFICATE_DOMAIN_SERVICE,
} from '~/domain/user/services/user-certificate-domain.service';

export interface BuildDocumentAggregateOptions {
  /** Уже прочитанный документ из хранилища (исключает повторное чтение BYTEA/HTML). */
  preloadedDocument?: DocumentDomainEntity | null;
  /** Кэшированный загрузчик приватного аккаунта в рамках одного пакетного запроса. */
  getPrivateAccount?: (username: string) => Promise<any>;
}

@Injectable()
export class DocumentAggregator {
  constructor(
    @Inject(DOCUMENT_REPOSITORY) private readonly documentRepository: DocumentRepository,
    @Inject(ACCOUNT_DOMAIN_SERVICE) private readonly accountDomainService: AccountDomainService,
    @Inject(USER_CERTIFICATE_DOMAIN_SERVICE)
    private readonly userCertificateService: UserCertificateDomainService
  ) {}
  private readonly EMPTY_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

  /**
   * Создает агрегат документов на основе полного документа и подписанного документа
   * Автоматически извлекает подписанта на основе username из документа
   * @param signedDoc Подписанный документ (метаинформация) в новом формате
   * @param options Опционально: предзагруженный документ и кэшированный загрузчик аккаунтов
   * @returns Агрегатор документов
   */
  public async buildDocumentAggregate(
    signedDoc: ISignedDocument,
    options?: BuildDocumentAggregateOptions
  ): Promise<DocumentDomainAggregate | null> {
    // Получаем полный документ по хешу
    if (signedDoc.doc_hash === this.EMPTY_HASH) return null;

    // Точная версия исходного документа по block_num подписанной meta:
    // одно тело (doc_hash) может иметь несколько версий черновика с разным
    // meta.block_num. Второй подписант обязан re-sign'ить ровно ту версию,
    // которую подписал первый, иначе meta_hash не сойдётся.
    const document =
      options?.preloadedDocument !== undefined
        ? options.preloadedDocument
        : await this.getDocumentByHash(
            signedDoc.doc_hash,
            typeof signedDoc.meta?.block_num === 'number' ? signedDoc.meta.block_num : undefined,
            signedDoc.meta
          );

    if (!document) return null;

    const loadPrivateAccount =
      options?.getPrivateAccount ?? ((username: string) => this.accountDomainService.getPrivateAccount(username));

    // Загружаем данные всех подписантов параллельно
    const signatureInfos: IExtendedSignatureInfo[] =
      signedDoc.signatures && signedDoc.signatures.length > 0
        ? await Promise.all(
            signedDoc.signatures.map(async (signature) => {
              const signer = await loadPrivateAccount(signature.signer);
              const signerCertificate = this.userCertificateService.createCertificateFromUserData(signer);

              return {
                id: signature.id,
                signed_hash: signature.signed_hash,
                signer: signature.signer,
                public_key: signature.public_key,
                signature: signature.signature,
                signed_at: signature.signed_at,
                is_valid: Classes.Document.validateSignature(signature),
                signer_certificate: signerCertificate,
                meta: signature.meta,
              };
            })
          )
        : [];

    // Формируем документ в соответствии с интерфейсом IExtendedSignedDocument
    const extendedDoc: IExtendedSignedDocument = {
      version: signedDoc.version,
      hash: signedDoc.hash,
      doc_hash: signedDoc.doc_hash,
      meta_hash: signedDoc.meta_hash,
      meta: signedDoc.meta,
      signatures: signatureInfos,
    };

    return new DocumentDomainAggregate(signedDoc.hash, extendedDoc, document);
  }

  /**
   * Получает документ по хешу
   * @param hash Хеш документа
   * @returns Документ
   */
  private async getDocumentByHash(hash: string, block_num?: number, meta?: unknown): Promise<DocumentDomainEntity | null> {
    const document = await this.documentRepository.findByHash(hash, block_num, meta);
    return document;
  }
}
