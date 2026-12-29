import { Inject, Injectable, Logger } from '@nestjs/common';
import { DocumentAggregator } from './document.aggregator';
import { DocumentPackageUtils } from './document-package-utils.aggregator';
import { AccountDomainService, ACCOUNT_DOMAIN_SERVICE } from '~/domain/account/services/account-domain.service';
import {
  UserCertificateDomainService,
  USER_CERTIFICATE_DOMAIN_SERVICE,
} from '~/domain/user/services/user-certificate-domain.service';
import { Cooperative, SovietContract } from 'cooptypes';
import { BlockchainActionHistoryService } from '~/domain/parser/services/blockchain-action-history.service';
import type { DocumentPackageAggregateDomainInterface } from '../interfaces/document-package-aggregate-domain.interface';
import type { StatementDetailAggregateDomainInterface } from '../interfaces/statement-detail-aggregate-domain.interface';
import type { DecisionDetailAggregateDomainInterface } from '../interfaces/decision-detail-aggregate-domain.interface';
import type { DocumentDomainAggregate } from '../aggregates/document-domain.aggregate';
import type { ISignedDocument } from '@coopenomics/innercoop';
import type { ExtendedBlockchainActionDomainInterface } from '~/domain/agenda/interfaces/extended-blockchain-action-domain.interface';

export interface DocumentPackageBatchContext {
  /** Предзагруженные последние `soviet::newdecision` по хэшу пакета (в верхнем регистре). */
  decisionsByPackage?: Map<string, Cooperative.Blockchain.IAction>;
  /** Предзагруженные `soviet::newact` по хэшу пакета (в верхнем регистре). */
  actsByPackage?: Map<string, Cooperative.Blockchain.IAction[]>;
  /** Предзагруженные `soviet::newlink` по хэшу пакета (в верхнем регистре). */
  linksByPackage?: Map<string, Cooperative.Blockchain.IAction[]>;
  /** Кэш приватных аккаунтов на время одного пакетного запроса. */
  accountCache?: Map<string, Promise<any>>;
  /** Кэш найденных соглашений (`newagreement`/`newresolved`) по `doc_hash`. */
  agreementDocCache?: Map<string, Promise<{ meta_hash: string; meta: unknown; signatures: any[] } | null>>;
}

function parseDocumentMeta(raw: unknown): { ok: true; value: ISignedDocument['meta'] } | { ok: false } {
  if (raw && typeof raw === 'object') return { ok: true, value: raw as ISignedDocument['meta'] };
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ok: false };
    return { ok: true, value: parsed as ISignedDocument['meta'] };
  } catch {
    return { ok: false };
  }
}

@Injectable()
export class DocumentPackageV1Aggregator {
  private readonly logger = new Logger(DocumentPackageV1Aggregator.name);
  constructor(
    // `forwardRef` снят: циклов между агрегаторами документов нет (FC1-18).
    @Inject(DocumentAggregator) private readonly documentAggregator: DocumentAggregator,
    @Inject(DocumentPackageUtils) private readonly documentPackageUtils: DocumentPackageUtils,
    @Inject(ACCOUNT_DOMAIN_SERVICE) private readonly accountDomainService: AccountDomainService,
    @Inject(USER_CERTIFICATE_DOMAIN_SERVICE)
    private readonly userCertificateService: UserCertificateDomainService,
    private readonly actionHistory: BlockchainActionHistoryService
  ) {}

  private getPrivateAccountCached(username: string | undefined, context?: DocumentPackageBatchContext): Promise<any> {
    if (!username) return Promise.resolve(null);
    if (!context?.accountCache) return this.accountDomainService.getPrivateAccount(username);
    let cached = context.accountCache.get(username);
    if (!cached) {
      cached = this.accountDomainService.getPrivateAccount(username);
      context.accountCache.set(username, cached);
    }
    return cached;
  }

  /**
   * Обрабатывает пакет документов версии 1 и выше (новый формат)
   * @param rawAction Блокчейн-действие
   * @param context Опциональный батч-контекст предзагруженных действий и кэша аккаунтов
   * @returns Агрегат пакета документов
   */
  async buildDocumentPackageAggregateV1(
    rawAction: Cooperative.Blockchain.IAction,
    context?: DocumentPackageBatchContext
  ): Promise<DocumentPackageAggregateDomainInterface> {
    const rawData: SovietContract.Actions.Registry.NewSubmitted.INewSubmitted = rawAction.data;

    // Собираем заявление, решение, акты и дополнительные ссылки параллельно.
    const [statementRes, decisionRes, actsRes, extraLinks] = await Promise.all([
      this.buildStatementV1(rawAction, rawData, context),
      this.buildDecisionV1(rawData, context),
      this.buildActsV1(rawData, context),
      this.buildLinksV1(rawData, context),
    ]);

    return {
      statement: statementRes.detail,
      decision: decisionRes.detail,
      acts: actsRes.details,
      links: [...statementRes.links, ...decisionRes.links, ...actsRes.links, ...extraLinks],
    };
  }

  private async buildLinkedAggregates(
    linkHashes: unknown,
    version: string,
    context?: DocumentPackageBatchContext
  ): Promise<DocumentDomainAggregate[]> {
    if (!Array.isArray(linkHashes) || linkHashes.length === 0) return [];
    const results = await Promise.all(linkHashes.map((linkHash) => this.buildLinkedAggregate(linkHash, version, context)));
    return results.filter((item): item is DocumentDomainAggregate => item !== null);
  }

  /**
   * Создает заявление (Statement) для версии 1+
   */
  private async buildStatementV1(
    rawAction: Cooperative.Blockchain.IAction,
    rawData: SovietContract.Actions.Registry.NewSubmitted.INewSubmitted,
    context?: DocumentPackageBatchContext
  ): Promise<{ detail: StatementDetailAggregateDomainInterface | null; links: DocumentDomainAggregate[] }> {
    const [mainDocument, account] = await Promise.all([
      this.documentPackageUtils.getDocumentByHash(rawData.document.doc_hash),
      this.getPrivateAccountCached(rawData.username, context),
    ]);
    if (!mainDocument) return { detail: null, links: [] };

    const linksPromise = this.buildLinkedAggregates(mainDocument?.meta?.links, rawData.document.version, context);

    if (!account) {
      return { detail: null, links: await linksPromise };
    }

    const actor_certificate = this.userCertificateService.createCertificateFromUserData(account);

    const extendedAction: ExtendedBlockchainActionDomainInterface = {
      ...rawAction,
      actor_certificate,
    };

    const signedMainDoc: ISignedDocument = {
      version: rawData.document.version,
      hash: rawData.document.hash,
      doc_hash: rawData.document.doc_hash,
      meta_hash: rawData.document.meta_hash,
      meta: mainDocument.meta,
      signatures: rawData.document.signatures,
    };

    const [documentAggregate, links] = await Promise.all([
      this.documentAggregator.buildDocumentAggregate(signedMainDoc, {
        preloadedDocument: mainDocument,
        getPrivateAccount: (u) => this.getPrivateAccountCached(u, context),
      }),
      linksPromise,
    ]);

    return {
      detail: documentAggregate ? { action: extendedAction, documentAggregate } : null,
      links,
    };
  }

  /**
   * Создает решение (Decision) для версии 1+
   */
  private async buildDecisionV1(
    rawData: SovietContract.Actions.Registry.NewSubmitted.INewSubmitted,
    context?: DocumentPackageBatchContext
  ): Promise<{ detail: DecisionDetailAggregateDomainInterface | null; links: DocumentDomainAggregate[] }> {
    const packageKey = String(rawData.package).toUpperCase();
    const decisionAction = context?.decisionsByPackage
      ? (context.decisionsByPackage.get(packageKey) ?? null)
      : await this.actionHistory.findLast({
          account: SovietContract.contractName.production,
          name: SovietContract.Actions.Registry.NewDecision.actionName,
          data: { package: packageKey },
        });
    if (!decisionAction) return { detail: null, links: [] };

    const [account, decisionDocument] = await Promise.all([
      this.getPrivateAccountCached(decisionAction.data?.username, context),
      this.documentPackageUtils.getDocumentByHash(decisionAction?.data?.document?.doc_hash),
    ]);
    if (!account || !decisionDocument) return { detail: null, links: [] };

    const actor_certificate = this.userCertificateService.createCertificateFromUserData(account);

    const extendedDecisionAction: ExtendedBlockchainActionDomainInterface = {
      ...decisionAction,
      actor_certificate,
    };

    const signedDecisionDoc: ISignedDocument = {
      version: decisionAction.data?.document?.version,
      hash: decisionAction.data?.document?.hash,
      doc_hash: decisionAction.data?.document?.doc_hash,
      meta_hash: decisionAction.data?.document?.meta_hash,
      meta: decisionDocument.meta,
      signatures: decisionAction.data?.document?.signatures || [],
    };

    const [documentAggregate, links] = await Promise.all([
      this.documentAggregator.buildDocumentAggregate(signedDecisionDoc, {
        preloadedDocument: decisionDocument,
        getPrivateAccount: (u) => this.getPrivateAccountCached(u, context),
      }),
      this.buildLinkedAggregates(decisionDocument?.meta?.links, decisionAction.data?.document?.version, context),
    ]);

    return {
      detail: documentAggregate
        ? {
            action: extendedDecisionAction,
            documentAggregate,
            votes_for: [],
            votes_against: [],
          }
        : null,
      links,
    };
  }

  /**
   * Создает акты (Acts) для версии 1+
   */
  private async buildActsV1(
    rawData: SovietContract.Actions.Registry.NewSubmitted.INewSubmitted,
    context?: DocumentPackageBatchContext
  ): Promise<{ details: DecisionDetailAggregateDomainInterface[]; links: DocumentDomainAggregate[] }> {
    const packageKey = String(rawData.package).toUpperCase();
    const actsResults = context?.actsByPackage
      ? (context.actsByPackage.get(packageKey) ?? [])
      : (
          await this.actionHistory.find(
            {
              account: SovietContract.contractName.production,
              name: SovietContract.Actions.Registry.NewAct.actionName,
              data: { package: packageKey },
            },
            1,
            100 // Получаем до 100 актов для пакета
          )
        )?.results || [];

    if (actsResults.length === 0) return { details: [], links: [] };

    const built = await Promise.all(actsResults.map((actAction) => this.buildSingleActV1(actAction, context)));

    const details: DecisionDetailAggregateDomainInterface[] = [];
    const links: DocumentDomainAggregate[] = [];
    for (const item of built) {
      if (item.detail) details.push(item.detail);
      if (item.links.length) links.push(...item.links);
    }

    return { details, links };
  }

  private async buildSingleActV1(
    actAction: Cooperative.Blockchain.IAction,
    context?: DocumentPackageBatchContext
  ): Promise<{ detail: DecisionDetailAggregateDomainInterface | null; links: DocumentDomainAggregate[] }> {
    const [account, actDocument] = await Promise.all([
      this.getPrivateAccountCached(actAction.data?.username, context),
      this.documentPackageUtils.getDocumentByHash(actAction?.data?.document?.doc_hash),
    ]);
    if (!account || !actDocument) return { detail: null, links: [] };

    const actor_certificate = this.userCertificateService.createCertificateFromUserData(account);
    const extendedActAction: ExtendedBlockchainActionDomainInterface = { ...actAction, actor_certificate };
    const signedActDoc: ISignedDocument = {
      version: actAction.data?.document?.version,
      hash: actAction.data?.document?.hash,
      doc_hash: actAction.data?.document?.doc_hash,
      meta_hash: actAction.data?.document?.meta_hash,
      meta: actDocument.meta,
      signatures: actAction.data?.document?.signatures || [],
    };

    const [documentAggregate, links] = await Promise.all([
      this.documentAggregator.buildDocumentAggregate(signedActDoc, {
        preloadedDocument: actDocument,
        getPrivateAccount: (u) => this.getPrivateAccountCached(u, context),
      }),
      this.buildLinkedAggregates(actDocument?.meta?.links, actAction.data?.document?.version, context),
    ]);

    return {
      detail: documentAggregate ? { action: extendedActAction, documentAggregate, votes_for: [], votes_against: [] } : null,
      links,
    };
  }

  /**
   * Строит агрегат связанного с заявлением документа (приложения) по его хэшу.
   *
   * Подписанный носитель соглашения ищется в двух источниках, потому что
   * соглашения уходят на цепь двумя путями:
   *   - непрограммные (program_id == 0) — через soviet::sndagreement,
   *     создавая действие реестра soviet::newagreement;
   *   - программные оферты ЦПП (program_id > 0, Эпик 2) — через wallet::signagree,
   *     которое пишет в wallet::users.programs[] и НЕ создаёт soviet::newagreement.
   *
   * Раньше все соглашения шли через soviet::sndagreement, поэтому агрегатор искал
   * приложение только в soviet::newagreement. После перевода программных оферт на
   * wallet::signagree они перестали находиться и молча выпадали из приложений к
   * заявлению на повестке совета. Связь восстанавливает фолбэк на
   * soviet::newresolved — общее уведомление, которое make_complete_document шлёт
   * на каждый вызов, включая wallet::signagree (см. findLinkedAgreementDocument).
   * Сам wallet::signagree агрегатор не опрашивает.
   *
   * @returns агрегат документа либо null, если документ или носитель подписи не найдены
   */
  private async buildLinkedAggregate(
    linkHash: string,
    version: string,
    context?: DocumentPackageBatchContext
  ): Promise<DocumentDomainAggregate | null> {
    const normalizedLinkHash = String(linkHash).toUpperCase();
    const agreementDocument = await this.findLinkedAgreementDocumentCached(normalizedLinkHash, context);
    if (!agreementDocument) return null;

    const parsedMeta = parseDocumentMeta(agreementDocument.meta);
    if (!parsedMeta.ok) {
      this.logger.warn(`Некорректный JSON в meta связанного документа ${normalizedLinkHash}`);
      return null;
    }

    const signedLinkedDoc: ISignedDocument = {
      version,
      hash: normalizedLinkHash,
      doc_hash: normalizedLinkHash,
      meta_hash: agreementDocument.meta_hash,
      meta: parsedMeta.value,
      signatures: agreementDocument.signatures || [],
    };

    // Документ читается ровно один раз внутри buildDocumentAggregate с точной версией по meta.
    return this.documentAggregator.buildDocumentAggregate(signedLinkedDoc, {
      getPrivateAccount: (u) => this.getPrivateAccountCached(u, context),
    });
  }

  private findLinkedAgreementDocumentCached(
    linkHash: string,
    context?: DocumentPackageBatchContext
  ): Promise<{ meta_hash: string; meta: unknown; signatures: any[] } | null> {
    if (!context?.agreementDocCache) return this.findLinkedAgreementDocument(linkHash);
    const key = String(linkHash).toUpperCase();
    let cached = context.agreementDocCache.get(key);
    if (!cached) {
      cached = this.findLinkedAgreementDocument(linkHash);
      context.agreementDocCache.set(key, cached);
    }
    return cached;
  }

  /**
   * Находит on-chain действие-носитель подписанного связанного документа по doc_hash.
   * Сначала ищет в реестре соглашений совета (soviet::newagreement — второе,
   * явное уведомление, которое дополнительно шлёт soviet::sndagreement), затем —
   * в общем уведомлении о завершённом документе (soviet::newresolved), которое
   * централизованно шлёт make_complete_document (lib/core/soviet/soviet.hpp) на
   * КАЖДЫЙ вызов — и из soviet::sndagreement, и из wallet::signagree — с
   * require_recipient(coopname), заданным один раз внутри newresolved.cpp.
   * Программные оферты (capital: Благорост/Генератор, program_id>0) идут через
   * wallet::signagree и не порождают newagreement, но newresolved у них есть
   * всегда — расширять notification-поверхность самого wallet::signagree не
   * нужно, единственное место для этого уже newresolved.cpp.
   * Возвращает поле document найденного действия либо null.
   */
  private async findLinkedAgreementDocument(
    linkHash: string
  ): Promise<{ meta_hash: string; meta: unknown; signatures: any[] } | null> {
    const docHashFilter = String(linkHash).toUpperCase();

    const sovietAgreement = await this.actionHistory.findLast({
      account: SovietContract.contractName.production,
      name: SovietContract.Actions.Registry.NewAgreement.actionName,
      data: { 'document.doc_hash': docHashFilter },
    });

    const sovietDocument = sovietAgreement?.data?.document;
    if (sovietDocument) return sovietDocument;

    const resolvedAgreement = await this.actionHistory.findLast({
      account: SovietContract.contractName.production,
      name: SovietContract.Actions.Registry.NewResolved.actionName,
      data: { 'document.doc_hash': docHashFilter },
    });

    const resolvedDocument = resolvedAgreement?.data?.document;
    if (resolvedDocument) return resolvedDocument;

    return null;
  }

  /**
   * Собирает связанные документы (Links) для версии 1+
   */
  private async buildLinksV1(
    rawData: SovietContract.Actions.Registry.NewSubmitted.INewSubmitted,
    context?: DocumentPackageBatchContext
  ): Promise<DocumentDomainAggregate[]> {
    const packageKey = String(rawData.package).toUpperCase();
    const linksResults = context?.linksByPackage
      ? (context.linksByPackage.get(packageKey) ?? [])
      : (
          await this.actionHistory.find(
            {
              account: SovietContract.contractName.production,
              name: SovietContract.Actions.Registry.NewLink.actionName,
              data: { package: packageKey },
            },
            1,
            10000 // Получаем до 10000 связанных документов для пакета
          )
        )?.results || [];

    if (linksResults.length === 0) return [];

    const built = await Promise.all(
      linksResults.map(async (linkAction) => {
        const doc = linkAction?.data?.document;
        if (!doc?.doc_hash) return null;

        // Документ читается один раз внутри buildDocumentAggregate с точной версией по meta.
        return this.documentAggregator.buildDocumentAggregate(doc, {
          getPrivateAccount: (u) => this.getPrivateAccountCached(u, context),
        });
      })
    );

    return built.filter((item): item is DocumentDomainAggregate => item !== null);
  }
}
