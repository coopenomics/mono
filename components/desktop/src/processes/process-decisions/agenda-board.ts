import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { SovietContract } from 'cooptypes';
import { useAgendaStore } from 'src/entities/Agenda/model';
import type { IAgenda } from 'src/entities/Agenda/model';
import { useSystemStore } from 'src/entities/System/model';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { type ChainChangeSignal, liveTable, useLiveReload } from 'src/shared/lib/realtime';
import { t } from 'src/shared/i18n';
import { useDecisionProcessor } from 'src/processes/process-decisions';
import { type AgendaActionKind, type VoteSide, votePress, votedSide } from 'src/entities/Agenda/lib/vote';

export type { AgendaActionKind };

export interface UseAgendaBoardOptions {
  /** Режим отдельной страницы вопроса: загружает и обновляет только этот пункт повестки. */
  decisionId?: () => number | null;
}

const MAX_TARGETED_ITEMS_PER_TICK = 5;

const CORE_AGENDA_COMMENTS_TABLE = { code: 'core', table: 'agenda_comments' } as const;
const CORE_AGENDA_COMMENT_READS_TABLE = { code: 'core', table: 'agenda_comment_reads' } as const;

function decisionSignal(coopname: string, decisionId: number): ChainChangeSignal {
  return {
    code: SovietContract.contractName.production,
    table: SovietContract.Tables.Decisions.tableName,
    scope: coopname,
    primary_key: String(decisionId),
    block_num: 0,
  };
}

function isTargetedDecisionSignal(signal: ChainChangeSignal): boolean {
  if (
    signal.code === SovietContract.contractName.production &&
    signal.table === SovietContract.Tables.Decisions.tableName
  ) {
    return true;
  }
  return (
    signal.code === 'core' &&
    (signal.table === CORE_AGENDA_COMMENTS_TABLE.table || signal.table === CORE_AGENDA_COMMENT_READS_TABLE.table)
  );
}

/**
 * Извлекает уникальные числовые `decision_id` из пачки сигналов `soviet::decisions`,
 * `core::agenda_comments` и `core::agenda_comment_reads`.
 * Возвращает `null`, если среди сигналов есть `soviet::boards`, невалидный ключ,
 * их больше порога или запрошен `resync` — тогда выполняется полная перечитка повестки.
 */
export function extractDecisionIdsFromSignals(signals?: ChainChangeSignal[]): number[] | null {
  if (!signals || signals.length === 0) return null;
  const ids = new Set<number>();
  for (const signal of signals) {
    if (!isTargetedDecisionSignal(signal)) return null;
    const id = Number(signal.primary_key);
    if (!Number.isInteger(id) || id <= 0) return null;
    ids.add(id);
    if (ids.size > MAX_TARGETED_ITEMS_PER_TICK) return null;
  }
  return ids.size > 0 ? [...ids] : null;
}

function useProcessingActions() {
  const processingActions = ref<Record<number, AgendaActionKind | null>>({});
  const setProcessingAction = (decision_id: number, kind: AgendaActionKind | null) => {
    processingActions.value = { ...processingActions.value, [decision_id]: kind };
  };
  const processingActionOf = (decision_id: number | string): AgendaActionKind | null =>
    processingActions.value[Number(decision_id)] ?? null;
  return { processingActions, setProcessingAction, processingActionOf };
}

function createLiveReloadHandler(
  options: UseAgendaBoardOptions | undefined,
  agendaStore: ReturnType<typeof useAgendaStore>,
  coopname: () => string,
) {
  return async (signals?: ChainChangeSignal[]): Promise<boolean> => {
    if (options?.decisionId) {
      const targetId = options.decisionId();
      if (!targetId) return true;
      if (signals && signals.length > 0 && signals.every(isTargetedDecisionSignal)) {
        if (!signals.some((s) => Number(s.primary_key) === targetId)) return true;
      }
      return agendaStore.refreshItem(targetId);
    }

    const ids = extractDecisionIdsFromSignals(signals);
    if (ids) {
      const results = await Promise.all(ids.map((id) => agendaStore.refreshItem(id)));
      return results.every(Boolean);
    }
    return agendaStore.refresh({ coopname: coopname() });
  };
}

function createAgendaActor(
  processing: ReturnType<typeof useProcessingActions>,
  afterSuccess: (decisionId: number) => Promise<unknown>,
): Act {
  return async (row, kind, action, successText): Promise<boolean> => {
    const decision_id = Number(row.table.id);
    if (processing.processingActions.value[decision_id]) return false;
    processing.setProcessingAction(decision_id, kind);
    try {
      try {
        await action(row);
      } catch (e) {
        FailAlert(e);
        return false;
      }
      SuccessAlert(successText);
      await afterSuccess(decision_id);
      return true;
    } finally {
      processing.setProcessingAction(decision_id, null);
    }
  };
}

/**
 * Работа с повесткой совета на экране: вопросы, их живое обновление и действия
 * члена совета и председателя с отметкой «идёт обработка» по вопросу. Одна
 * логика у списка повестки и у отдельной страницы вопроса.
 */
export function useAgendaBoard(options?: UseAgendaBoardOptions) {
  const route = useRoute();
  const systemStore = useSystemStore();
  const processor = useDecisionProcessor();
  const agendaStore = useAgendaStore();
  const coopname = () => (route.params.coopname as string) || systemStore.info.coopname;

  const decisions = computed(() => processor.decisions.value);
  const processing = useProcessingActions();

  const live = useLiveReload(
    [
      liveTable(SovietContract, SovietContract.Tables.Decisions),
      liveTable(SovietContract, SovietContract.Tables.Boards),
      CORE_AGENDA_COMMENTS_TABLE,
      CORE_AGENDA_COMMENT_READS_TABLE,
    ],
    createLiveReloadHandler(options, agendaStore, coopname),
  );

  const act = createAgendaActor(processing, (decisionId) =>
    options?.decisionId ? live.refresh() : live.refresh([decisionSignal(coopname(), decisionId)]),
  );

  const onAuthorizeDecision = (row: IAgenda) =>
    act(row, 'authorize', processor.authorizeAndExecuteDecision, t('cooperative.listOfAgendaQuestions.approvedSuccess'));
  const onDeclineDecision = (row: IAgenda, reason = '') =>
    act(row, 'decline', (r) => processor.declineDecision(r, reason), t('cooperative.listOfAgendaQuestions.rejectedSuccess'));
  const { onVoteFor, onVoteAgainst } = voteButtons(processor, act);
  const load = () => {
    if (!options?.decisionId) return processor.loadDecisions(coopname()).catch(FailAlert);
    const id = options.decisionId();
    if (!id) return Promise.resolve();
    const alreadyLoaded = decisions.value.some((d) => Number(d.table.id) === id);
    return agendaStore.loadAgendaItem(id, alreadyLoaded).catch(FailAlert);
  };

  return {
    decisions,
    loading: processor.loading,
    processingActions: processing.processingActions,
    processingActionOf: processing.processingActionOf,
    isVotedFor: processor.isVotedFor,
    isVotedAgainst: processor.isVotedAgainst,
    isVotedAny: processor.isVotedAny,
    formatDecisionTitle: processor.formatDecisionTitle,
    onAuthorizeDecision,
    onDeclineDecision,
    onVoteFor,
    onVoteAgainst,
    load,
  };
}

type Processor = ReturnType<typeof useDecisionProcessor>;
type Act = (
  row: IAgenda,
  kind: AgendaActionKind,
  action: (row: IAgenda) => Promise<unknown>,
  successText: string,
) => Promise<boolean>;

/**
 * Кнопки голоса члена совета. Повторное нажатие на выбранную кнопку снимает
 * голос: член совета, нажавший не ту кнопку, снимает голос и голосует заново.
 * Другая кнопка до снятия заблокирована — сменить сторону одним нажатием нельзя.
 */
function voteButtons(processor: Processor, act: Act) {
  const press = (row: IAgenda, side: VoteSide) => {
    const kind: AgendaActionKind = side === 'for' ? 'vote-for' : 'vote-against';
    const voted = votedSide(processor.isVotedFor(row.table), processor.isVotedAgainst(row.table));
    if (votePress(voted, side) === 'cancel')
      return act(row, kind, processor.cancelVoteDecision, t('cooperative.listOfAgendaQuestions.voteCancelledSuccess'));
    const vote = side === 'for' ? processor.voteForDecision : processor.voteAgainstDecision;
    return act(row, kind, vote, t('cooperative.listOfAgendaQuestions.voteAcceptedSuccess'));
  };
  return {
    onVoteFor: (row: IAgenda) => press(row, 'for'),
    onVoteAgainst: (row: IAgenda) => press(row, 'against'),
  };
}
