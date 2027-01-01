import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { v4 as uuid } from 'uuid';
import { SovietContract } from 'cooptypes';
import { Registry } from '@coopenomics/docs-templates';
import {
  DECISION_TRACKING_PORT,
  DecisionEventType,
  DecisionTrackedEvent,
  FREE_DECISION_PORT,
  type IDecisionTrackingPort,
  type IFreeDecisionPort,
  type ISignedDocument,
  type TrackingRule,
} from '@coopenomics/innercoop';
import config from '~/config/config';
import { sha256 } from '~/utils/sha256';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { DocumentDomainService } from '~/domain/document/services/document-domain.service';
import { DocumentDomainEntity } from '~/domain/document/entity/document-domain.entity';
import { DocumentValidationService } from '~/domain/document/services/document-validation.service';
import { BLOCKCHAIN_PORT, type BlockchainPort } from '~/domain/common/ports/blockchain.port';
import { DRAFT_BLOCKCHAIN_PORT, type DraftBlockchainPort } from '~/domain/common/ports/draft-blockchain.port';
import { SOVIET_BLOCKCHAIN_PORT, type SovietBlockchainPort } from '~/domain/common/ports/soviet-blockchain.port';
import type { ActionDomainInterface } from '~/domain/parser/interfaces/action-domain.interface';
import { DOCUMENT_DECLARATION_QUERY_PORT, type DocumentDeclarationQueryPort } from '../ports/document-declaration-query.port';
import { DocumentApprovalRequirement, DocumentApprovalState } from '../enums/document-approval.enums';
import type { DocumentTemplateView } from '../interfaces/document-template-view.interface';
import { PROJECT_FREE_DECISION_REPOSITORY, type ProjectFreeDecisionRepository } from '~/domain/common/repositories/project-free-decision.repository';
import { DocumentApprovalStateService } from './document-approval-state.service';
import { nowChainTimePoint, toChainTimePoint } from './decision-date';
import { onboardingExtensionOf } from '../constants/core-document-declarations';
import { t as i18nT } from '~/i18n';
import { DomainError } from '@coopenomics/extension-kit';

/** Метка правила отслеживания, заведённого фабрикой утверждений. */
export const DOCUMENT_APPROVAL_RULE_KIND = 'document_approval';

/** Событие для уведомлений: совет отклонил или не рассмотрел в срок утверждение редакции. */
export const DOCUMENT_APPROVAL_DECLINED_EVENT = 'document-approval.declined';

export interface DocumentApprovalDeclinedPayload {
  coopname: string;
  registry_ids: number[];
  decision_id: number;
  reason: 'declined' | 'expired';
}

export interface ProposeDocumentApprovalInput {
  coopname: string;
  registry_ids: number[];
  username: string;
  title?: string;
  /**
   * Шаг подключения расширения, который закрывает это решение. Без него шаг
   * выводится из пакета: документы ядра ведёт расширение `chairman`.
   */
  onboarding?: { extension: string; step: string };
  /** Хэш приватных параметров документов, если шаблон их требует (параметры ЦПП). */
  doc_data_hash?: string;
  /** Проект из `prepare`; вместе с подписанным документом завершает публикацию. */
  project_id?: string;
  /** Документ проекта, подписанный ключом председателя. */
  document?: ISignedDocument;
}

/** Подготовленный к подписи проект решения об утверждении редакции. */
export interface PreparedDocumentApproval {
  project_id: string | null;
  document: DocumentDomainEntity | null;
  already_pending: boolean;
}

interface RuleMetadata {
  kind: typeof DOCUMENT_APPROVAL_RULE_KIND;
  extension: string;
  registry_ids: number[];
  versions: Record<string, number>;
  text_hashes: Record<string, string>;
  bundle: string | null;
  decision_id?: number;
  /** Совместимость с онбордингом: пакет, унаследовавший шаг, закрывает и шаг. */
  onboarding_step?: string;
}

interface RenderedBlank {
  registry_id: number;
  title: string;
  html: string;
  text_hash: string;
}

/**
 * Снимок подготовленного вынесения на совет. Хранится в записи проекта
 * (`document_approval`): совет голосует именно за этот текст, поэтому правило
 * отслеживания после подписания должно ссылаться на те же редакции и хэши,
 * даже если состояние между prepare и propose успело измениться.
 */
interface PreparedApprovalSnapshot {
  title: string;
  vars_field: string;
  metadata: RuleMetadata;
}

/** Повторы записи утверждения в цепь, если она не прошла с первого раза. */
const APPROVE_ATTEMPTS = 3;
const APPROVE_RETRY_DELAY_MS = 3_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Вынесение редакции документа на совет и фиксация утверждения.
 *
 * Совет голосует за текст: проект решения собирает бэкенд, вкладывая в него
 * бланк утверждаемой редакции из цепи и хэш текста. После решения фабрика
 * отслеживания находит правило по хэшу, и этот сервис пишет утверждение в
 * `draft::approvals` от имени кооператива. Отклонение и просрочка снимают
 * правило, документ возвращается в прежнее состояние.
 */
@Injectable()
export class DocumentApprovalProposalService {
  constructor(
    private readonly state: DocumentApprovalStateService,
    @Inject(DOCUMENT_DECLARATION_QUERY_PORT)
    private readonly declarations: DocumentDeclarationQueryPort,
    @Inject(FREE_DECISION_PORT)
    private readonly freeDecision: IFreeDecisionPort,
    @Inject(PROJECT_FREE_DECISION_REPOSITORY)
    private readonly projects: ProjectFreeDecisionRepository,
    @Inject(DECISION_TRACKING_PORT)
    private readonly tracking: IDecisionTrackingPort,
    @Inject(DRAFT_BLOCKCHAIN_PORT)
    private readonly draftChain: DraftBlockchainPort,
    @Inject(SOVIET_BLOCKCHAIN_PORT)
    private readonly sovietChain: SovietBlockchainPort,
    @Inject(BLOCKCHAIN_PORT)
    private readonly blockchain: BlockchainPort,
    private readonly documents: DocumentDomainService,
    private readonly documentValidation: DocumentValidationService,
    private readonly eventEmitter: EventEmitter2,
    private readonly logger: WinstonLoggerService
  ) {
    this.logger.setContext(DocumentApprovalProposalService.name);
  }

  /**
   * Подготовить проект решения об утверждении редакции: создать проект и
   * сгенерировать документ, не публикуя его. Председатель подписывает документ
   * своим ключом на клиенте, после чего вызывает `propose` с `project_id` и
   * подписанным документом. Повторный вызов при активной повестке ничего не
   * создаёт и сообщает `already_pending`.
   */
  public async prepare(input: ProposeDocumentApprovalInput): Promise<PreparedDocumentApproval> {
    const { selected, alreadyPending, allTemplates } = await this.selectTemplates(input);
    if (alreadyPending.length > 0) {
      this.logger.info(
        `Документы ${alreadyPending.map((t) => t.registry_id).join(', ')} уже в повестке — подготовка пропущена`
      );
      return { project_id: null, document: null, already_pending: true };
    }

    const blanks = await this.renderBlanks(input.coopname, selected, input.doc_data_hash);
    const project_id = uuid();
    const title = resolveTitle(input, selected, blanks);
    const snapshot: PreparedApprovalSnapshot = {
      title,
      vars_field: sharedVarsField(selected),
      metadata: buildRuleMetadata(input, selected, blanks, undefined, allTemplates),
    };
    const project = {
      id: project_id,
      title,
      question: buildQuestion(selected, blanks),
      decision: buildDecision(selected, blanks),
      document_approval: snapshot,
    };

    await this.freeDecision.createProjectOfFreeDecision(project);

    const document = await this.freeDecision.generateProjectOfFreeDecisionDocument(
      {
        project_id,
        coopname: input.coopname,
        username: input.username,
        registry_id: Registry.ProjectFreeDecision.registry_id,
        title,
      },
      {}
    );

    return { project_id, document: document as unknown as DocumentDomainEntity, already_pending: false };
  }

  /**
   * Вынести документ или пакет на совет подписанным документом проекта.
   * Повторный вызов при активной повестке ничего не создаёт и возвращает
   * текущее состояние.
   */
  public async propose(input: ProposeDocumentApprovalInput): Promise<DocumentTemplateView[]> {
    const { selected, alreadyPending } = await this.selectTemplates(input);
    if (alreadyPending.length > 0) {
      this.logger.info(
        `Документы ${alreadyPending.map((t) => t.registry_id).join(', ')} уже в повестке — повторное вынесение пропущено`
      );
      return selected;
    }

    if (!input.project_id || !input.document) {
      throw DomainError.badRequest('DOCUMENT_APPROVAL_SIGNED_DOCUMENT_REQUIRED');
    }

    const signedDocument = input.document;
    const validation = await this.documentValidation.validateSignedDocument('free_decision', signedDocument);
    if (!validation.is_valid) {
      if (!validation.original_found && validation.signatures_valid) {
        throw DomainError.badRequest('DOCUMENT_NOT_FOUND');
      }
      throw DomainError.badRequest('DOCUMENT_APPROVAL_DOCUMENT_INVALID', {
        reason: validation.error_message ?? '',
      });
    }

    const meta = (signedDocument.meta ?? {}) as Record<string, unknown>;
    if (String(meta.project_id ?? '') !== input.project_id) {
      throw DomainError.badRequest('DOCUMENT_APPROVAL_PROJECT_MISMATCH');
    }

    const project = await this.projects.findById(input.project_id).catch(() => null);
    const snapshot = (project as unknown as { document_approval?: PreparedApprovalSnapshot } | null)?.document_approval;
    if (!snapshot) {
      throw DomainError.badRequest('DOCUMENT_APPROVAL_PROJECT_NOT_FOUND');
    }
    if (!sameRegistryIds(snapshot.metadata.registry_ids, [...new Set(input.registry_ids)])) {
      throw DomainError.badRequest('DOCUMENT_APPROVAL_PROJECT_MISMATCH');
    }

    await this.freeDecision.publishProjectOfFreeDecision({
      coopname: input.coopname,
      username: input.username,
      meta: JSON.stringify({
        kind: DOCUMENT_APPROVAL_RULE_KIND,
        project_id: input.project_id,
        title: snapshot.title,
        registry_ids: snapshot.metadata.registry_ids,
      }),
      document: signedDocument,
    });

    const hash = String(signedDocument.hash);
    const decision_id = await this.lookupDecisionId(input.coopname, hash);
    const metadata: RuleMetadata = {
      ...snapshot.metadata,
      ...(decision_id ? { decision_id } : {}),
    };

    await this.tracking.registerTrackingRule({
      hash,
      event_type: DecisionEventType.SOVIET_DECISION,
      vars_field: snapshot.vars_field,
      metadata,
    });

    this.logger.info(
      `Редакции документов ${metadata.registry_ids.join(', ')} вынесены на совет: hash=${hash}, decision_id=${decision_id ?? '—'}`
    );

    const ids = new Set(metadata.registry_ids);
    return (await this.state.getTemplates(input.coopname)).filter((t) => ids.has(t.registry_id));
  }

  /**
   * Служебный путь шагов подключения расширений: проект собирает бэкенд и
   * публикует без клиентской подписи (у шага онбординга нет отдельного
   * действия подписи документа на столе). Для вынесения редакции шаблонов из
   * реестра используется только `prepare` + `propose` с подписью председателя.
   */
  public async proposeOnboarding(input: ProposeDocumentApprovalInput): Promise<DocumentTemplateView[]> {
    const { selected, alreadyPending, allTemplates } = await this.selectTemplates(input);
    if (alreadyPending.length > 0) {
      this.logger.info(
        `Документы ${alreadyPending.map((t) => t.registry_id).join(', ')} уже в повестке — повторное вынесение пропущено`
      );
      return selected;
    }

    const blanks = await this.renderBlanks(input.coopname, selected, input.doc_data_hash);
    const hash = await this.publishSystemProject(input, selected, blanks);
    return this.finalizeProposal(input, selected, blanks, allTemplates, hash);
  }

  private async finalizeProposal(
    input: ProposeDocumentApprovalInput,
    selected: DocumentTemplateView[],
    blanks: RenderedBlank[],
    allTemplates: DocumentTemplateView[],
    hash: string
  ): Promise<DocumentTemplateView[]> {
    const decision_id = await this.lookupDecisionId(input.coopname, hash);
    const metadata = buildRuleMetadata(input, selected, blanks, decision_id, allTemplates);

    await this.tracking.registerTrackingRule({
      hash,
      event_type: DecisionEventType.SOVIET_DECISION,
      vars_field: sharedVarsField(selected),
      metadata,
    });

    this.logger.info(
      `Редакции документов ${metadata.registry_ids.join(', ')} вынесены на совет: hash=${hash}, decision_id=${decision_id ?? '—'}`
    );

    const ids = new Set(metadata.registry_ids);
    return (await this.state.getTemplates(input.coopname)).filter((t) => ids.has(t.registry_id));
  }

  private async renderBlanks(
    coopname: string,
    selected: DocumentTemplateView[],
    doc_data_hash?: string
  ): Promise<RenderedBlank[]> {
    const blanks: RenderedBlank[] = [];
    for (const template of selected) {
      blanks.push(await this.renderBlank(coopname, template, 'current', doc_data_hash));
    }
    return blanks;
  }

  /** Проверяет вход и находит документы; все они обязаны быть одного приложения. */
  private async selectTemplates(
    input: ProposeDocumentApprovalInput
  ): Promise<{
    selected: DocumentTemplateView[];
    alreadyPending: DocumentTemplateView[];
    allTemplates: DocumentTemplateView[];
  }> {
    if (input.coopname !== config.coopname) {
      throw DomainError.badRequest('DOCUMENT_APPROVAL_COOPERATIVE_NOT_SERVED');
    }
    const registry_ids = [...new Set(input.registry_ids)];
    if (registry_ids.length === 0) throw DomainError.badRequest('DOCUMENT_APPROVAL_NO_DOCUMENTS_SELECTED');

    const templates = await this.state.getTemplates(input.coopname);
    const selected = registry_ids.map((id) => this.pickTemplate(templates, id));
    const extension = selected[0]!.extension_name;
    if (selected.some((t) => t.extension_name !== extension)) {
      throw DomainError.badRequest('DOCUMENT_APPROVAL_MIXED_EXTENSIONS');
    }
    return {
      selected,
      alreadyPending: selected.filter((t) => t.state === DocumentApprovalState.Pending),
      allTemplates: templates,
    };
  }

  /**
   * Решение совета принято: правило найдено по хэшу. Пишем утверждение каждой
   * редакции в цепь. Реквизиты протокола в `vars` уже записала фабрика
   * отслеживания.
   */
  @OnEvent(DecisionTrackedEvent.eventName)
  async handleDecisionTracked(event: DecisionTrackedEvent): Promise<void> {
    const metadata = event.result.metadata as Partial<RuleMetadata> | undefined;
    if (metadata?.kind !== DOCUMENT_APPROVAL_RULE_KIND) return;

    const decision_id = Number(event.result.decision_id);
    if (!Number.isFinite(decision_id) || decision_id <= 0) {
      this.logger.error(`Решение по правилу ${event.result.rule_id} без номера — утверждение не записано`);
      return;
    }
    const approved_at = toChainTimePoint(event.result.decision_date) ?? nowChainTimePoint();

    for (const rawRegistryId of metadata.registry_ids ?? []) {
      const target = approvalTarget(metadata, rawRegistryId);
      if (!target) {
        this.logger.error(
          `Правило ${event.result.rule_id}: некорректные данные утверждения документа ${String(rawRegistryId)} — запись пропущена`
        );
        continue;
      }
      await this.approveWithRetry({
        coopname: config.coopname,
        username: config.coopname,
        decision_id,
        approved_at,
        ...target,
      });
    }
  }

  @OnEvent(`action::${SovietContract.contractName.production}::${SovietContract.Actions.Decisions.Declinedec.actionName}`)
  async handleDeclined(action: ActionDomainInterface): Promise<void> {
    await this.releasePending(action, 'declined');
  }

  @OnEvent(`action::${SovietContract.contractName.production}::${SovietContract.Actions.Decisions.Cancelexprd.actionName}`)
  async handleExpired(action: ActionDomainInterface): Promise<void> {
    await this.releasePending(action, 'expired');
  }

  /**
   * Совет отклонил решение или оно снято как просроченное: правило снимается,
   * документ возвращается в прежнее состояние, председатель получает
   * уведомление и может вынести документ снова.
   */
  private async releasePending(action: ActionDomainInterface, reason: 'declined' | 'expired'): Promise<void> {
    const data = action.data as { coopname?: string; decision_id?: string | number } | undefined;
    const decision_id = Number(data?.decision_id);
    if (!Number.isFinite(decision_id)) return;

    const rules = (await this.tracking.getActiveRules()).filter((rule) => this.isOurRuleForDecision(rule, decision_id));
    for (const rule of rules) {
      await this.tracking.deactivateRule(rule.id);
      const metadata = rule.metadata as RuleMetadata;
      this.logger.info(
        `Утверждение документов ${metadata.registry_ids.join(', ')} снято с повестки: решение ${decision_id} ${reason === 'declined' ? 'отклонено' : 'просрочено'}`
      );
      this.eventEmitter.emit(DOCUMENT_APPROVAL_DECLINED_EVENT, {
        coopname: String(data?.coopname ?? config.coopname),
        registry_ids: metadata.registry_ids,
        decision_id,
        reason,
      } satisfies DocumentApprovalDeclinedPayload);
    }
  }

  private isOurRuleForDecision(rule: TrackingRule, decision_id: number): boolean {
    const metadata = rule.metadata as Partial<RuleMetadata> | undefined;
    return metadata?.kind === DOCUMENT_APPROVAL_RULE_KIND && Number(metadata.decision_id) === decision_id;
  }

  private pickTemplate(templates: DocumentTemplateView[], registry_id: number): DocumentTemplateView {
    const template = templates.find((t) => t.registry_id === registry_id);
    if (!template) throw DomainError.badRequest('DOCUMENT_APPROVAL_TEMPLATE_NOT_DECLARED', { registryId: registry_id });
    if (template.approval !== DocumentApprovalRequirement.Required) {
      throw DomainError.badRequest('DOCUMENT_APPROVAL_NOT_REQUIRED', { registryId: registry_id });
    }
    if (template.current_version === null) throw DomainError.badRequest('DOCUMENT_APPROVAL_TEMPLATE_NOT_FOUND', { registryId: registry_id });
    if (template.state === DocumentApprovalState.Approved) {
      throw DomainError.badRequest('DOCUMENT_APPROVAL_ALREADY_APPROVED', { registryId: registry_id });
    }
    return template;
  }

  /**
   * Бланк документа для просмотра из реестра шаблонов и для решения совета:
   * утверждённая редакция (без явного блока источник данных подставит её сам)
   * или текущая редакция сети — та, что предлагается совету.
   */
  public async renderBlankHtml(
    coopname: string,
    registry_id: number,
    edition: 'approved' | 'current',
    doc_data_hash?: string
  ): Promise<RenderedBlank> {
    const template = (await this.state.getTemplates(coopname)).find((t) => t.registry_id === registry_id);
    if (!template) throw DomainError.badRequest('DOCUMENT_APPROVAL_TEMPLATE_NOT_DECLARED', { registryId: registry_id });
    return this.renderBlank(coopname, template, edition, doc_data_hash);
  }

  /**
   * Совет голосует за текст, поэтому в решение всегда уходит сама форма.
   * Сначала документ собирается своей фабрикой без подписанта — так положения
   * и соглашения получают реквизиты и параметры программы. Формам нужны данные
   * события (пайщик, суммы, платёж), которых у совета нет: тогда собирается
   * бланк того же шаблона с прочерками на месте этих полей. Хэш решения и
   * строки утверждения — от того текста, который увидел совет.
   */
  private async renderBlank(
    coopname: string,
    template: DocumentTemplateView,
    edition: 'approved' | 'current',
    doc_data_hash?: string
  ): Promise<RenderedBlank> {
    // Утверждаемая редакция — текущий текст сети на голове цепи. Без явного
    // блока источник данных подставил бы утверждённую редакцию, то есть старую.
    const block_num = edition === 'current' ? Number((await this.blockchain.getInfo()).head_block_num) : undefined;
    const registry_id = template.registry_id;
    try {
      const document = await this.documents.generateDocument({
        data: {
          coopname,
          username: coopname,
          registry_id,
          ...(block_num ? { block_num } : {}),
          ...(doc_data_hash ? { doc_data_hash } : {}),
        },
        options: { skip_save: true, skip_pdf: true, blank_signer: true },
      });
      return { registry_id, title: document.meta?.title || template.title, html: document.html, text_hash: sha256(document.html) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.info(`Документ ${registry_id} без данных события не собирается (${message}) — собираю бланк формы с прочерками`);
      const blank = await this.documents.generateBlank({
        coopname,
        registry_id,
        ...(block_num ? { block_num } : {}),
        ...(doc_data_hash ? { doc_data_hash } : {}),
      });
      return { registry_id, title: blank.title || template.title, html: blank.html, text_hash: sha256(blank.html) };
    }
  }

  private async publishSystemProject(
    input: ProposeDocumentApprovalInput,
    selected: DocumentTemplateView[],
    blanks: RenderedBlank[]
  ): Promise<string> {
    const project_id = uuid();
    const title = resolveTitle(input, selected, blanks);

    await this.freeDecision.createProjectOfFreeDecision({
      id: project_id,
      title,
      question: buildQuestion(selected, blanks),
      decision: buildDecision(selected, blanks),
    });

    const generated = await this.freeDecision.generateProjectOfFreeDecisionDocument(
      {
        project_id,
        coopname: input.coopname,
        username: input.username,
        registry_id: Registry.ProjectFreeDecision.registry_id,
        title,
      },
      {}
    );

    const document: ISignedDocument = {
      version: (generated.meta as any)?.version || '1.0',
      hash: generated.hash,
      doc_hash: (generated.meta as any)?.doc_hash || generated.hash,
      meta_hash: (generated.meta as any)?.meta_hash || generated.hash,
      meta: generated.meta,
      signatures: (generated.meta as any)?.signatures || [],
    };

    await this.freeDecision.publishProjectOfFreeDecision({
      coopname: input.coopname,
      username: input.username,
      meta: JSON.stringify({
        kind: DOCUMENT_APPROVAL_RULE_KIND,
        project_id,
        title,
        registry_ids: selected.map((t) => t.registry_id),
      }),
      document,
    });

    return generated.hash;
  }

  /**
   * Номер решения по хэшу повестки. Публикация вернулась после разбора своего
   * блока, поэтому строка решения уже в цепи — одно чтение, без повторов.
   */
  private async lookupDecisionId(coopname: string, hash: string): Promise<number | undefined> {
    const decisions = await this.sovietChain.getDecisions(coopname);
    const found = decisions.find((d) => String((d as any).hash ?? '').toLowerCase() === hash.toLowerCase());
    if (found) return Number(found.id);
    this.logger.warn(`Решение по хэшу ${hash} в цепи не найдено — отклонение по номеру отслеживаться не будет`);
    return undefined;
  }

  private async approveWithRetry(data: Parameters<DraftBlockchainPort['approveDraft']>[0]): Promise<void> {
    for (let attempt = 1; attempt <= APPROVE_ATTEMPTS; attempt++) {
      try {
        await this.draftChain.approveDraft(data);
        this.logger.info(`Редакция ${data.version} документа ${data.registry_id} утверждена решением ${data.decision_id}`);
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Не удалось записать утверждение документа ${data.registry_id} (попытка ${attempt}/${APPROVE_ATTEMPTS}): ${message}`
        );
        // timing: backoff — повтор записи утверждения после отказа цепи.
        if (attempt < APPROVE_ATTEMPTS) await sleep(APPROVE_RETRY_DELAY_MS);
      }
    }
  }
}

/** Номер документа и редакция из правила; `null`, если данные правила повреждены. */
function approvalTarget(
  metadata: Partial<RuleMetadata>,
  rawRegistryId: unknown
): { registry_id: number; version: number; text_hash: string } | null {
  const registry_id = Number(rawRegistryId);
  const version = Number(metadata.versions?.[String(registry_id)]);
  if (!Number.isInteger(registry_id) || registry_id <= 0) return null;
  if (!Number.isInteger(version) || version <= 0) return null;
  return {
    registry_id,
    version,
    text_hash: metadata.text_hashes?.[String(registry_id)] ?? sha256(''),
  };
}

/** Поле `vars` для реквизитов протокола: одно на пакет, иначе не пишем. */
function sharedVarsField(selected: DocumentTemplateView[]): string {
  const fields = new Set(selected.map((t) => t.vars_field).filter((f): f is string => Boolean(f)));
  return fields.size === 1 ? [...fields][0]! : '';
}

/**
 * Правило отслеживания: что утверждается и какой шаг подключения закрывает
 * решение. Слушатели онбординга закрывают шаг по паре (расширение шага, ключ
 * шага): документы ядра ведёт расширение `chairman`, у остальных шаг = пакет.
 */
function buildRuleMetadata(
  input: ProposeDocumentApprovalInput,
  selected: DocumentTemplateView[],
  blanks: RenderedBlank[],
  decision_id: number | undefined,
  allTemplates: DocumentTemplateView[]
): RuleMetadata {
  const extension = selected[0]!.extension_name;
  const bundle = selected.every((t) => t.bundle === selected[0]!.bundle) ? selected[0]!.bundle : null;
  const selectedIds = new Set(selected.map((t) => t.registry_id));
  // Шаг онбординга закрываем только когда все обязательные шаблоны пакета либо уже
  // утверждены, либо входят в текущее решение — частичный выбор не закрывает шаг.
  const bundleComplete =
    bundle !== null &&
    allTemplates
      .filter(
        (t) =>
          t.extension_name === extension &&
          t.bundle === bundle &&
          t.approval === DocumentApprovalRequirement.Required
      )
      .every((t) => t.state === DocumentApprovalState.Approved || selectedIds.has(t.registry_id));
  const onboarding =
    input.onboarding ?? (bundleComplete && bundle ? { extension: onboardingExtensionOf(extension), step: bundle } : null);
  return {
    kind: DOCUMENT_APPROVAL_RULE_KIND,
    extension: onboarding?.extension ?? extension,
    registry_ids: selected.map((t) => t.registry_id),
    versions: Object.fromEntries(selected.map((t) => [String(t.registry_id), t.current_version as number])),
    text_hashes: Object.fromEntries(blanks.map((b) => [String(b.registry_id), b.text_hash])),
    bundle,
    ...(decision_id ? { decision_id } : {}),
    ...(onboarding ? { onboarding_step: onboarding.step } : {}),
  };
}

function sameRegistryIds(left: number[], right: number[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function resolveTitle(input: ProposeDocumentApprovalInput, selected: DocumentTemplateView[], blanks: RenderedBlank[]): string {
  return (input.title?.trim() || buildTitle(selected, blanks)).substring(0, 200);
}

function buildTitle(selected: DocumentTemplateView[], blanks: RenderedBlank[]): string {
  if (selected.length === 1) {
    return i18nT('documentApproval.documentApprovalProposal.titleSingle', { version: selected[0]!.current_version, title: blanks[0]!.title });
  }
  return i18nT('documentApproval.documentApprovalProposal.titleMultiple', { count: selected.length });
}

function buildQuestion(selected: DocumentTemplateView[], blanks: RenderedBlank[]): string {
  if (selected.length === 1) {
    return i18nT('documentApproval.documentApprovalProposal.questionSingle', { version: selected[0]!.current_version, title: blanks[0]!.title });
  }
  const list = blanks.map((b, i) => i18nT('documentApproval.documentApprovalProposal.questionItem', { title: b.title, version: selected[i]!.current_version })).join(', ');
  return i18nT('documentApproval.documentApprovalProposal.questionMultiple', { list });
}

function buildDecision(selected: DocumentTemplateView[], blanks: RenderedBlank[]): string {
  return blanks
    .map((blank, i) => {
      const template = selected[i]!;
      // i18n-ignore: текст решения совета об утверждении редакции документа — официальный документ, остаётся на языке юрисдикции
      const head = `Утвердить редакцию № ${template.current_version} документа «${blank.title}» в следующей форме (хэш текста ${blank.text_hash}) и применять её в кооперативе с даты настоящего решения.`;
      return `<p>${head}</p>\n${blank.html}`;
    })
    .join('\n<hr/>\n');
}
