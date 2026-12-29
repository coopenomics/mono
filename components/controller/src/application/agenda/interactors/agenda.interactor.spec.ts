import { AgendaInteractor } from './agenda.interactor';

/**
 * Регрессия FF5-3: точечная загрузка одного вопроса повестки по `decision_id`
 * (`getAgendaItemById`) и лёгкий счётчик непроголосованных вопросов
 * (`getUnvotedCount`) без сборки пакетов документов.
 */
describe('AgendaInteractor — getAgendaItemById и getUnvotedCount', () => {
  const documentPackageAggregator = {
    buildDocumentPackageAggregate: jest.fn(),
  };
  const sovietBlockchainPort = {
    getDecisions: jest.fn(),
    getDecision: jest.fn(),
  };
  const actionHistory = {
    findLast: jest.fn(),
    findByPackages: jest.fn(),
  };

  const interactor = new AgendaInteractor(
    documentPackageAggregator as any,
    sovietBlockchainPort as any,
    actionHistory as any
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('getAgendaItemById читает одну строку решения по decision_id и собирает пакет только для неё', async () => {
    const decision = { id: 7, hash: 'abcd', username: 'alice', votes_for: ['bob'], votes_against: [] };
    const submittedAction = { account: 'soviet', name: 'newsubmitted', data: { package: 'ABCD' } };
    const documents = { statement: { documentAggregate: { hash: 'ABCD' } }, decision: null, acts: [], links: [] };

    sovietBlockchainPort.getDecision.mockResolvedValue(decision);
    actionHistory.findLast.mockResolvedValue(submittedAction);
    documentPackageAggregator.buildDocumentPackageAggregate.mockResolvedValue(documents);

    const item = await interactor.getAgendaItemById('voskhod', 7);

    expect(item).toEqual({ table: decision, action: submittedAction, documents });
    expect(sovietBlockchainPort.getDecision).toHaveBeenCalledWith('voskhod', '7');
    expect(sovietBlockchainPort.getDecisions).not.toHaveBeenCalled();
    expect(actionHistory.findLast).toHaveBeenCalledWith({
      account: 'soviet',
      name: 'newsubmitted',
      data: { package: 'ABCD' },
    });
  });

  it('getAgendaItemById возвращает null, если решение уже снято из таблицы decisions', async () => {
    sovietBlockchainPort.getDecision.mockResolvedValue(null);

    const item = await interactor.getAgendaItemById('voskhod', 99);

    expect(item).toBeNull();
    expect(actionHistory.findLast).not.toHaveBeenCalled();
    expect(documentPackageAggregator.buildDocumentPackageAggregate).not.toHaveBeenCalled();
  });

  it('getAgendaItemById возвращает null для неположительных и нецелых decision_id без обращения к цепи', async () => {
    for (const invalid of [0, -1, 1.5, Number.NaN]) {
      await expect(interactor.getAgendaItemById('voskhod', invalid)).resolves.toBeNull();
    }
    expect(sovietBlockchainPort.getDecision).not.toHaveBeenCalled();
  });

  it('getUnvotedCount считает вопросы без голоса члена совета, не загружая документы и действия', async () => {
    sovietBlockchainPort.getDecisions.mockResolvedValue([
      { id: 1, votes_for: ['alice'], votes_against: [] },
      { id: 2, votes_for: [], votes_against: ['alice'] },
      { id: 3, votes_for: ['bob'], votes_against: [] },
      { id: 4, votes_for: [], votes_against: [] },
    ]);

    const count = await interactor.getUnvotedCount('voskhod', 'alice');

    expect(count).toBe(2);
    expect(actionHistory.findByPackages).not.toHaveBeenCalled();
    expect(documentPackageAggregator.buildDocumentPackageAggregate).not.toHaveBeenCalled();
  });

  it('getUnvotedCount возвращает 0 при пустом имени пользователя без обращения к цепи', async () => {
    const count = await interactor.getUnvotedCount('voskhod', '');

    expect(count).toBe(0);
    expect(sovietBlockchainPort.getDecisions).not.toHaveBeenCalled();
  });
});
