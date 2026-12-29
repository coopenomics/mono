import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { SovietContract } from 'cooptypes';

const m = vi.hoisted(() => ({
  routeParams: { coopname: 'voskhod', id: '7' } as Record<string, string | undefined>,
  systemCoopname: 'voskhod',
  refresh: vi.fn(),
  refreshItem: vi.fn(),
  loadAgendaItem: vi.fn(),
  loadDecisions: vi.fn(),
  voteForDecision: vi.fn(),
  voteAgainstDecision: vi.fn(),
  cancelVoteDecision: vi.fn(),
  authorizeAndExecuteDecision: vi.fn(),
  declineDecision: vi.fn(),
  liveRefresh: vi.fn(),
  failAlert: vi.fn(),
  successAlert: vi.fn(),
  capturedLiveReload: null as ((signals?: any[]) => unknown) | null,
}));

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: m.routeParams }),
}));
vi.mock('src/entities/System/model', () => ({
  useSystemStore: () => ({ info: { coopname: m.systemCoopname } }),
}));
vi.mock('src/entities/Agenda/model', () => ({
  useAgendaStore: () => ({
    refresh: m.refresh,
    refreshItem: m.refreshItem,
    loadAgendaItem: m.loadAgendaItem,
  }),
}));
vi.mock('src/processes/process-decisions', () => ({
  useDecisionProcessor: () => ({
    decisions: ref([{ table: { id: 7, votes_for: [], votes_against: [] } }]),
    loading: ref(false),
    loadDecisions: m.loadDecisions,
    voteForDecision: m.voteForDecision,
    voteAgainstDecision: m.voteAgainstDecision,
    cancelVoteDecision: m.cancelVoteDecision,
    authorizeAndExecuteDecision: m.authorizeAndExecuteDecision,
    declineDecision: m.declineDecision,
    isVotedFor: () => false,
    isVotedAgainst: () => false,
    isVotedAny: () => false,
    formatDecisionTitle: () => '',
  }),
}));
vi.mock('src/shared/api', () => ({
  FailAlert: m.failAlert,
  SuccessAlert: m.successAlert,
}));
vi.mock('src/shared/i18n', () => ({
  t: (key: string) => key,
}));
vi.mock('src/shared/lib/realtime', () => ({
  liveTable: (contract: { contractName: { production: string } }, table: { tableName: string }) => ({
    code: contract.contractName.production,
    table: table.tableName,
  }),
  useLiveReload: (_tables: unknown, reload: (signals?: any[]) => unknown) => {
    m.capturedLiveReload = reload;
    return {
      refresh: (signals?: any[]) => {
        m.liveRefresh(signals);
        return Promise.resolve(reload(signals)).then(() => undefined);
      },
    };
  },
}));

const { extractDecisionIdsFromSignals, useAgendaBoard } = await import(
  'src/processes/process-decisions/agenda-board'
);

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('extractDecisionIdsFromSignals', () => {
  const code = SovietContract.contractName.production;
  const decisionsTable = SovietContract.Tables.Decisions.tableName;
  const boardsTable = SovietContract.Tables.Boards.tableName;

  it('возвращает уникальные числовые id для пачки сигналов soviet::decisions, core::agenda_comments и core::agenda_comment_reads', () => {
    const ids = extractDecisionIdsFromSignals([
      { code, table: decisionsTable, scope: 'voskhod', primary_key: '7', block_num: 10 },
      { code: 'core', table: 'agenda_comments', scope: 'voskhod', primary_key: '7', block_num: 0 },
      { code: 'core', table: 'agenda_comment_reads', scope: 'voskhod', primary_key: '12', block_num: 0 },
    ]);
    expect(ids).toEqual([7, 12]);
  });

  it('возвращает null при resync, смене состава совета или превышении порога', () => {
    expect(extractDecisionIdsFromSignals(undefined)).toBeNull();
    expect(extractDecisionIdsFromSignals([])).toBeNull();
    expect(
      extractDecisionIdsFromSignals([
        { code, table: decisionsTable, scope: 'voskhod', primary_key: '7', block_num: 10 },
        { code, table: boardsTable, scope: 'voskhod', primary_key: '1', block_num: 10 },
      ]),
    ).toBeNull();
    expect(
      extractDecisionIdsFromSignals(
        [1, 2, 3, 4, 5, 6].map((id) => ({
          code,
          table: decisionsTable,
          scope: 'voskhod',
          primary_key: String(id),
          block_num: 10,
        })),
      ),
    ).toBeNull();
  });
});

describe('useAgendaBoard — действия, guard и точечное обновление', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.routeParams.coopname = 'voskhod';
    m.refresh.mockResolvedValue(true);
    m.refreshItem.mockResolvedValue(true);
    m.loadAgendaItem.mockResolvedValue(null);
    m.loadDecisions.mockResolvedValue([]);
    m.liveRefresh.mockResolvedValue(undefined);
  });

  it('блокирует повторный клик по вопросу, сбрасывает processingAction в finally и точечно обновляет пункт', async () => {
    const tx = deferred();
    m.voteForDecision.mockReturnValueOnce(tx.promise);
    const board = useAgendaBoard();
    const row = { table: { id: 7, votes_for: [], votes_against: [] } } as any;

    const first = board.onVoteFor(row);
    expect(board.processingActionOf(7)).toBe('vote-for');

    // Повторное нажатие пока запрос активен игнорируется.
    const duplicate = await board.onVoteFor(row);
    expect(duplicate).toBe(false);
    expect(m.voteForDecision).toHaveBeenCalledTimes(1);

    tx.resolve();
    expect(await first).toBe(true);
    expect(board.processingActionOf(7)).toBeNull();
    expect(m.liveRefresh).toHaveBeenCalledTimes(1);
    expect(m.refreshItem).toHaveBeenCalledWith(7);
    expect(m.refresh).not.toHaveBeenCalled();
  });

  it('сбрасывает processingAction и показывает FailAlert при ошибке мутации', async () => {
    m.authorizeAndExecuteDecision.mockRejectedValueOnce(new Error('chain error'));
    const board = useAgendaBoard();
    const row = { table: { id: 7, votes_for: [], votes_against: [] } } as any;

    expect(await board.onAuthorizeDecision(row)).toBe(false);
    expect(board.processingActionOf(7)).toBeNull();
    expect(m.failAlert).toHaveBeenCalledTimes(1);
    expect(m.refreshItem).not.toHaveBeenCalled();
  });

  it('в режиме отдельной страницы вопроса игнорирует сигналы чужих вопросов и обновляет только свой', async () => {
    const code = SovietContract.contractName.production;
    const decisionsTable = SovietContract.Tables.Decisions.tableName;
    useAgendaBoard({ decisionId: () => 7 });

    await m.capturedLiveReload?.([
      { code, table: decisionsTable, scope: 'voskhod', primary_key: '99', block_num: 10 },
    ]);
    expect(m.refreshItem).not.toHaveBeenCalled();

    await m.capturedLiveReload?.([
      { code, table: decisionsTable, scope: 'voskhod', primary_key: '7', block_num: 11 },
    ]);
    expect(m.refreshItem).toHaveBeenCalledWith(7);
    expect(m.refresh).not.toHaveBeenCalled();
  });

  it('использует фолбэк systemStore.info.coopname, если в route.params нет coopname', async () => {
    m.routeParams.coopname = undefined;
    const board = useAgendaBoard();

    await board.load();
    expect(m.loadDecisions).toHaveBeenCalledWith('voskhod');
  });
});
