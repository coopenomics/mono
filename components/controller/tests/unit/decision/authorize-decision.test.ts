/**
 * Предпроверка наличия и статуса решения совета перед `authorizeDecision` (#74).
 *
 * Исполненное решение удаляется из `soviet::decisions` действием `soviet::exec`.
 * Без предпроверки повторный вызов или гонка с роботом совета доходили до цепи
 * и давали HTTP 500 «Документ не найден» в GlitchTip.
 */
import { DomainError, domainErrorMessage } from '@coopenomics/extension-kit';
import { DecisionInteractor } from '~/application/decision/use-cases/decision.interactor';

function makeInteractor(decision: { id: number; authorized?: boolean } | null) {
  const blockchainDoc = { version: '1.1.0', hash: 'abc', doc_hash: 'def', meta_hash: 'ghi', meta: '{}', signatures: [] };
  const chain = {
    getDecision: jest.fn(async () => decision),
    authorizeDecision: jest.fn(async () => ({ id: 'tx-auth' })),
  };
  const utils = {
    convertSignedDocumentToBlockchainFormat: jest.fn(() => blockchainDoc),
  };
  const reasons = {
    save: jest.fn(),
    remove: jest.fn(),
    find: jest.fn(),
    findEntry: jest.fn(),
  };
  const sut = new DecisionInteractor(chain as never, utils as never, reasons as never);
  return { sut, chain, utils, blockchainDoc };
}

const sampleInput = {
  coopname: 'voskhod',
  chairman: 'ant',
  decision_id: 145,
  document: { version: '1.1.0', hash: 'abc' } as never,
};

describe('DecisionInteractor.authorizeDecision', () => {
  it('утверждает и исполняет существующее неутверждённое решение в цепи', async () => {
    const { sut, chain, utils, blockchainDoc } = makeInteractor({ id: 145, authorized: false });

    const res = await sut.authorizeDecision(sampleInput);

    expect(res).toEqual({ id: 'tx-auth' });
    expect(chain.getDecision).toHaveBeenCalledWith('voskhod', '145');
    expect(utils.convertSignedDocumentToBlockchainFormat).toHaveBeenCalledWith(sampleInput.document);
    expect(chain.authorizeDecision).toHaveBeenCalledWith(
      {
        coopname: 'voskhod',
        chairman: 'ant',
        decision_id: 145,
        document: blockchainDoc,
        permission: 'active',
      },
      {
        executer: 'ant',
        coopname: 'voskhod',
        decision_id: 145,
      },
    );
  });

  it('возвращает 409 SOVIET_DECISION_NOT_FOUND без вызова цепи, если решения нет в таблице', async () => {
    const { sut, chain, utils } = makeInteractor(null);

    await expect(sut.authorizeDecision(sampleInput)).rejects.toMatchObject({
      code: 'SOVIET_DECISION_NOT_FOUND',
      status: 409,
    });
    expect(chain.authorizeDecision).not.toHaveBeenCalled();
    expect(utils.convertSignedDocumentToBlockchainFormat).not.toHaveBeenCalled();
  });

  it('возвращает 409 SOVIET_DECISION_ALREADY_AUTHORIZED без вызова цепи, если решение уже утверждено', async () => {
    const { sut, chain, utils } = makeInteractor({ id: 145, authorized: true });

    let caught: unknown;
    try {
      await sut.authorizeDecision(sampleInput);
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(DomainError);
    expect(caught).toMatchObject({
      code: 'SOVIET_DECISION_ALREADY_AUTHORIZED',
      status: 409,
    });
    expect(chain.authorizeDecision).not.toHaveBeenCalled();
    expect(utils.convertSignedDocumentToBlockchainFormat).not.toHaveBeenCalled();
  });

  it('текст отказа цепи об уже утверждённом решении не зависит от номера решения', () => {
    // Отказ контракта приходит с params.message и без decisionId: словарь
    // должен отдавать понятный текст, а не подстановку {decisionId}.
    expect(
      domainErrorMessage('SOVIET_DECISION_ALREADY_AUTHORIZED', {
        message: 'Решение уже утверждено председателем совета',
      }),
    ).toBe('Решение уже утверждено председателем совета');
  });
});
