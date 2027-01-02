import { DomainError } from '@coopenomics/extension-kit';
import { FreeDecisionService } from '~/application/free-decision/services/free-decision.service';

/**
 * Свободное решение подаёт только сам инициатор: член совета не может
 * выдать вопрос за другого пайщика, подменив username в запросе.
 */
describe('FreeDecisionService — инициатор только вошедший', () => {
  function build() {
    const interactor = {
      generateProjectOfFreeDecisionDocument: jest.fn(async () => ({ hash: 'h' })),
      generateFreeDecisionDocument: jest.fn(async () => ({ hash: 'h' })),
      publishProjectOfFreeDecision: jest.fn(async () => true),
    } as any;
    const agenda = { getAgendaItemByHash: jest.fn(async () => null) } as any;
    return { service: new FreeDecisionService(interactor, agenda), interactor };
  }

  it.each(['generateProjectOfFreeDecision', 'publishProjectOfFreeDecision'])(
    '%s: чужое имя в запросе — отказ FREE_DECISION_INITIATOR_MISMATCH до работы',
    async (method) => {
      const { service, interactor } = build();
      const data: any = {
        coopname: 'voskhod',
        username: 'bob',
        project_id: 'p1',
        decision_id: 1,
        document: { hash: 'h' },
      };
      const call =
        method === 'publishProjectOfFreeDecision'
          ? (service[method] as any)(data, 'ant')
          : (service[method] as any)(data, {}, 'ant');
      const err = await call.catch((e: any) => e);
      expect(err).toBeInstanceOf(DomainError);
      expect(err.code).toBe('FREE_DECISION_INITIATOR_MISMATCH');
      expect(interactor.publishProjectOfFreeDecision).not.toHaveBeenCalled();
      expect(interactor.generateProjectOfFreeDecisionDocument).not.toHaveBeenCalled();
    }
  );

  it('председатель собирает протокол по чужому вопросу: имя автора в запросе допустимо', async () => {
    const { service, interactor } = build();
    const data: any = { coopname: 'voskhod', username: 'bob', project_id: 'p1', decision_id: 1 };

    await service.generateFreeDecision(data, {});

    expect(interactor.generateFreeDecisionDocument).toHaveBeenCalledWith(data, {});
  });

  it('своё имя проходит проект и публикацию', async () => {
    const { service, interactor } = build();
    const data: any = { coopname: 'voskhod', username: 'ant', project_id: 'p1', decision_id: 1, document: { hash: 'h' } };

    await service.generateProjectOfFreeDecision(data, {}, 'ant');
    await service.publishProjectOfFreeDecision(data, 'ant');

    expect(interactor.generateProjectOfFreeDecisionDocument).toHaveBeenCalledTimes(1);
    expect(interactor.publishProjectOfFreeDecision).toHaveBeenCalledWith(data, { requireSigned: true });
  });
});
