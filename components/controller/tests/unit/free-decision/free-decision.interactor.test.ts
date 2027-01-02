import { webcrypto } from 'node:crypto';
import { PrivateKey, KeyType } from '@wharfkit/antelope';

(globalThis as any).window = { crypto: webcrypto };

jest.mock('~/config/config', () => ({
  __esModule: true,
  default: { coopname: 'voskhod' },
}));

import { Classes } from '@coopenomics/sdk';
import { DomainError } from '@coopenomics/extension-kit';
import { Registry } from '@coopenomics/docs-templates';
import { FreeDecisionInteractor } from '~/application/free-decision/interactors/free-decision.interactor';
import { DocumentValidationService } from '~/domain/document/services/document-validation.service';

const COOP = 'voskhod';
const DOC_HASH = 'B2'.repeat(32);

function makeDraft(metaOverrides: Record<string, any> = {}) {
  return {
    full_title: 'Проект свободного решения',
    html: '<p>Проект</p>',
    hash: DOC_HASH,
    meta: {
      registry_id: Registry.ProjectFreeDecision.registry_id,
      coopname: COOP,
      username: 'ant',
      project_id: 'proj-1',
      block_num: 10,
      ...metaOverrides,
    },
    binary: '',
  };
}

function makeInteractor(storedDraft: any) {
  const documentRepository = { findByHash: jest.fn(async () => storedDraft) } as any;
  const documentDomainService = { getDocumentByHash: jest.fn(async () => storedDraft) } as any;
  const projectRepo = { create: jest.fn() } as any;
  const sovietBlockchainPort = { publishProjectOfFreeDecision: jest.fn(async () => ({})) } as any;
  const validationService = new DocumentValidationService(documentRepository);

  const interactor = new FreeDecisionInteractor(
    documentDomainService,
    projectRepo,
    sovietBlockchainPort,
    validationService
  );

  return { interactor, sovietBlockchainPort, documentRepository };
}

describe('FreeDecisionInteractor.publishProjectOfFreeDecision', () => {
  it('пользовательский вход (requireSigned=true): подлинный подписанный документ публикуется', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const draft = makeDraft();
    const signed = await new Classes.Document(key.toWif()).signDocument(draft as any, 'ant', 1);
    const { interactor, sovietBlockchainPort } = makeInteractor(draft);

    await expect(
      interactor.publishProjectOfFreeDecision(
        { coopname: COOP, username: 'ant', meta: '{}', document: signed as any },
        { requireSigned: true }
      )
    ).resolves.toBe(true);
    expect(sovietBlockchainPort.publishProjectOfFreeDecision).toHaveBeenCalledTimes(1);
  });

  it('пользовательский вход (requireSigned=true): неподписанный документ отклоняется (FREE_DECISION_DOCUMENT_INVALID)', async () => {
    const draft = makeDraft();
    const { interactor, sovietBlockchainPort } = makeInteractor(draft);
    const unsigned = {
      version: '1.1.0',
      hash: DOC_HASH,
      doc_hash: DOC_HASH,
      meta_hash: DOC_HASH,
      meta: draft.meta,
      signatures: [],
    };

    const err = await interactor
      .publishProjectOfFreeDecision(
        { coopname: COOP, username: 'ant', meta: '{}', document: unsigned as any },
        { requireSigned: true }
      )
      .catch((e) => e);

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('FREE_DECISION_DOCUMENT_INVALID');
    expect(sovietBlockchainPort.publishProjectOfFreeDecision).not.toHaveBeenCalled();
  });

  it('пользовательский вход (requireSigned=true): подмена meta при том же doc_hash отклоняется', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const storedDraft = makeDraft({ project_id: 'proj-original' });
    const forgedDraft = makeDraft({ project_id: 'proj-forged' });
    const forgedSigned = await new Classes.Document(key.toWif()).signDocument(forgedDraft as any, 'ant', 1);
    const { interactor, sovietBlockchainPort } = makeInteractor(storedDraft);

    const err = await interactor
      .publishProjectOfFreeDecision(
        { coopname: COOP, username: 'ant', meta: '{}', document: forgedSigned as any },
        { requireSigned: true }
      )
      .catch((e) => e);

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('FREE_DECISION_DOCUMENT_INVALID');
    expect(sovietBlockchainPort.publishProjectOfFreeDecision).not.toHaveBeenCalled();
  });

  it('пользовательский вход (requireSigned=true): оригинала нет в базе — отказ DOCUMENT_NOT_FOUND', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const draft = makeDraft();
    const signed = await new Classes.Document(key.toWif()).signDocument(draft as any, 'ant', 1);
    const { interactor, sovietBlockchainPort } = makeInteractor(null);

    const err = await interactor
      .publishProjectOfFreeDecision(
        { coopname: COOP, username: 'ant', meta: '{}', document: signed as any },
        { requireSigned: true }
      )
      .catch((e) => e);

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('DOCUMENT_NOT_FOUND');
    expect(sovietBlockchainPort.publishProjectOfFreeDecision).not.toHaveBeenCalled();
  });

  it('системная публикация (онбординг, requireSigned не задан): неподписанный черновик из базы проходит', async () => {
    const draft = makeDraft();
    const { interactor, sovietBlockchainPort } = makeInteractor(draft);
    const systemDoc = {
      version: '1.0',
      hash: DOC_HASH,
      doc_hash: DOC_HASH,
      meta_hash: DOC_HASH,
      meta: draft.meta,
      signatures: [],
    };

    await expect(
      interactor.publishProjectOfFreeDecision({ coopname: COOP, username: 'ant', meta: '{}', document: systemDoc as any })
    ).resolves.toBe(true);
    expect(sovietBlockchainPort.publishProjectOfFreeDecision).toHaveBeenCalledTimes(1);
  });

  it('имя в документе не совпадает с подающим — отказ до цепи (FREE_DECISION_INITIATOR_MISMATCH)', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const draft = makeDraft({ username: 'bob' });
    const signed = await new Classes.Document(key.toWif()).signDocument(draft as any, 'ant', 1);
    const { interactor, sovietBlockchainPort } = makeInteractor(draft);

    const err = await interactor
      .publishProjectOfFreeDecision(
        { coopname: COOP, username: 'ant', meta: '{}', document: signed as any },
        { requireSigned: true }
      )
      .catch((e) => e);

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('FREE_DECISION_INITIATOR_MISMATCH');
    expect(sovietBlockchainPort.publishProjectOfFreeDecision).not.toHaveBeenCalled();
  });

  it('документ подписан не инициатором — отказ до цепи (FREE_DECISION_SIGNER_MISMATCH)', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const draft = makeDraft();
    const signed = await new Classes.Document(key.toWif()).signDocument(draft as any, 'ant', 1);
    signed.signatures = signed.signatures.map((sig: any) => ({ ...sig, signer: 'mallory' }));
    const { interactor, sovietBlockchainPort } = makeInteractor(draft);

    const err = await interactor
      .publishProjectOfFreeDecision(
        { coopname: COOP, username: 'ant', meta: '{}', document: signed as any },
        { requireSigned: true }
      )
      .catch((e) => e);

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('FREE_DECISION_SIGNER_MISMATCH');
    expect(sovietBlockchainPort.publishProjectOfFreeDecision).not.toHaveBeenCalled();
  });

  it('системный порт с переданной подписью: подделанная подпись или meta всё равно отклоняется', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const storedDraft = makeDraft({ project_id: 'proj-1' });
    const forgedDraft = makeDraft({ project_id: 'proj-evil' });
    const forgedSigned = await new Classes.Document(key.toWif()).signDocument(forgedDraft as any, 'ant', 1);
    const { interactor, sovietBlockchainPort } = makeInteractor(storedDraft);

    const err = await interactor
      .publishProjectOfFreeDecision({ coopname: COOP, username: 'ant', meta: '{}', document: forgedSigned as any })
      .catch((e) => e);

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('FREE_DECISION_DOCUMENT_INVALID');
    expect(sovietBlockchainPort.publishProjectOfFreeDecision).not.toHaveBeenCalled();
  });
});
