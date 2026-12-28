/**
 * Unit-тесты BranchInteractor.selectBranch — подача заявления пайщика о выборе
 * кооперативного участка.
 *
 * Контракт `soviet::selectbranch` авторизован кооперативом целиком, поэтому
 * сверка «кто подаёт», «на кого выписан документ» и подлинности документа
 * по оригиналу в базе — обязанность backend:
 *   - чужой username в теле запроса → 403, на цепь ничего не отправляется;
 *   - подменённые meta (например, braname) или невалидная подпись → 400 (BRANCH_DOCUMENT_INVALID);
 *   - подписанное заявление на другого пайщика или на другой участок → 400;
 *   - согласованный подлинный документ → действие отправляется на цепь.
 */
import { webcrypto } from 'node:crypto';
import { PrivateKey, KeyType } from '@wharfkit/antelope';

(globalThis as any).window = { crypto: webcrypto };

jest.mock('~/config/config', () => ({
  __esModule: true,
  default: { coopname: 'voskhod' },
}));

import { BadRequestException } from '@nestjs/common';
import httpStatus from 'http-status';
import { Classes } from '@coopenomics/sdk';
import { DomainError } from '@coopenomics/extension-kit';
import { Registry } from '@coopenomics/docs-templates';
import { BranchInteractor } from '~/application/branch/use-cases/branch.interactor';
import { DocumentValidationService } from '~/domain/document/services/document-validation.service';

const COOP = 'voskhod';
const BRANAME = 'axslcjrlmjaq';
const DOC_HASH = 'A1'.repeat(32);

function makeRawDraft(metaOverrides: Record<string, any> = {}) {
  return {
    full_title: 'Заявление пайщика о выборе кооперативного участка',
    html: '<p>Заявление</p>',
    hash: DOC_HASH,
    meta: {
      title: 'Заявление пайщика о выборе кооперативного участка',
      registry_id: Registry.SelectBranchStatement.registry_id,
      lang: 'ru',
      generator: 'coopjs',
      version: '2026.8.9',
      coopname: COOP,
      username: 'ant',
      created_at: '10.08.2026 14:53',
      block_num: 1,
      timezone: 'Europe/Moscow',
      links: [],
      braname: BRANAME,
      ...metaOverrides,
    },
    binary: '',
  };
}

async function makeSignedDocument(metaOverrides: Record<string, any> = {}) {
  const key = PrivateKey.generate(KeyType.K1);
  const draft = makeRawDraft(metaOverrides);
  const signed = await new Classes.Document(key.toWif()).signDocument(draft as any, 'ant', 1);
  return { draft, signed };
}

function makeInteractor(storedDraft: any) {
  const documentRepository = { findByHash: jest.fn(async () => storedDraft) } as any;
  const branchBlockchainPort = { selectBranch: jest.fn(async () => ({})) } as any;
  const validationService = new DocumentValidationService(documentRepository);

  const interactor = new BranchInteractor(
    {} as any, // paymentMethodRepository
    {} as any, // organizationRepository
    {} as any, // individualRepository
    documentRepository,
    branchBlockchainPort,
    {} as any, // documentInteractor
    {} as any, // branchCard
    validationService
  );

  return { interactor, documentRepository, branchBlockchainPort };
}

describe('BranchInteractor.selectBranch', () => {
  it('подаёт подлинное подписанное заявление за себя — действие отправляется на цепь', async () => {
    const { draft, signed } = await makeSignedDocument();
    const { interactor, branchBlockchainPort } = makeInteractor(draft);

    await expect(
      interactor.selectBranch({ coopname: COOP, username: 'ant', braname: BRANAME, document: signed } as any, 'ant')
    ).resolves.toBe(true);

    expect(branchBlockchainPort.selectBranch).toHaveBeenCalledTimes(1);
    const sent = branchBlockchainPort.selectBranch.mock.calls[0][0];
    expect(sent.username).toBe('ant');
    expect(sent.braname).toBe(BRANAME);
    expect(typeof sent.document.meta).toBe('string');
  });

  it('чужой пайщик в теле запроса — 403 и ничего не отправляется на цепь', async () => {
    const { draft, signed } = await makeSignedDocument();
    const { interactor, branchBlockchainPort } = makeInteractor(draft);

    let thrown: unknown;
    try {
      await interactor.selectBranch(
        { coopname: COOP, username: 'ant', braname: BRANAME, document: signed } as any,
        'someoneelse'
      );
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(DomainError);
    expect((thrown as DomainError).getStatus()).toBe(httpStatus.FORBIDDEN);
    expect(branchBlockchainPort.selectBranch).not.toHaveBeenCalled();
  });

  it('подмена meta.braname при том же doc_hash (подпись на подменённый участок) — отказ BRANCH_DOCUMENT_INVALID', async () => {
    const storedDraft = makeRawDraft({ braname: 'originalbrn1' });
    const { signed: forgedSigned } = await makeSignedDocument({ braname: BRANAME });
    const { interactor, branchBlockchainPort } = makeInteractor(storedDraft);

    const err = await interactor
      .selectBranch({ coopname: COOP, username: 'ant', braname: BRANAME, document: forgedSigned } as any, 'ant')
      .catch((e) => e);

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('BRANCH_DOCUMENT_INVALID');
    expect(branchBlockchainPort.selectBranch).not.toHaveBeenCalled();
  });

  it('неподписанный документ (signatures: []) — отказ BRANCH_DOCUMENT_INVALID', async () => {
    const { draft, signed } = await makeSignedDocument();
    const { interactor, branchBlockchainPort } = makeInteractor(draft);

    const err = await interactor
      .selectBranch(
        { coopname: COOP, username: 'ant', braname: BRANAME, document: { ...signed, signatures: [] } } as any,
        'ant'
      )
      .catch((e) => e);

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('BRANCH_DOCUMENT_INVALID');
    expect(branchBlockchainPort.selectBranch).not.toHaveBeenCalled();
  });

  it('документ выписан на другого пайщика — 400', async () => {
    const { draft, signed } = await makeSignedDocument({ username: 'zedthsruylcf' });
    const { interactor, branchBlockchainPort } = makeInteractor(draft);

    await expect(
      interactor.selectBranch({ coopname: COOP, username: 'ant', braname: BRANAME, document: signed } as any, 'ant')
    ).rejects.toThrow(BadRequestException);
    expect(branchBlockchainPort.selectBranch).not.toHaveBeenCalled();
  });

  it('в документе другой участок, чем выбран — 400', async () => {
    const { draft, signed } = await makeSignedDocument({ braname: 'hokfdgkscmva' });
    const { interactor, branchBlockchainPort } = makeInteractor(draft);

    await expect(
      interactor.selectBranch({ coopname: COOP, username: 'ant', braname: BRANAME, document: signed } as any, 'ant')
    ).rejects.toThrow(BadRequestException);
    expect(branchBlockchainPort.selectBranch).not.toHaveBeenCalled();
  });

  it('документ не найден в реестре — 400 (BRANCH_DOCUMENT_NOT_FOUND)', async () => {
    const { signed } = await makeSignedDocument();
    const { interactor, branchBlockchainPort } = makeInteractor(null);

    const err = await interactor
      .selectBranch({ coopname: COOP, username: 'ant', braname: BRANAME, document: signed } as any, 'ant')
      .catch((e) => e);

    expect(err).toBeInstanceOf(DomainError);
    expect(err.code).toBe('BRANCH_DOCUMENT_NOT_FOUND');
    expect(branchBlockchainPort.selectBranch).not.toHaveBeenCalled();
  });

  it('чужой кооператив — 400', async () => {
    const { draft, signed } = await makeSignedDocument();
    const { interactor, branchBlockchainPort } = makeInteractor(draft);

    await expect(
      interactor.selectBranch(
        { coopname: 'othercoop', username: 'ant', braname: BRANAME, document: signed } as any,
        'ant'
      )
    ).rejects.toThrow(DomainError);
    expect(branchBlockchainPort.selectBranch).not.toHaveBeenCalled();
  });
});
