import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { SovietContract } from 'cooptypes';
import { useAgendaStore } from 'src/entities/Agenda/model';
import type { IAgenda } from 'src/entities/Agenda/model';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { liveTable, useLiveReload } from 'src/shared/lib/realtime';
import { t } from 'src/shared/i18n';
import { useDecisionProcessor } from 'src/processes/process-decisions';
import { type AgendaActionKind, type VoteSide, votePress, votedSide } from 'src/entities/Agenda/lib/vote';

export type { AgendaActionKind };

/**
 * Работа с повесткой совета на экране: вопросы, их живое обновление и действия
 * члена совета и председателя с отметкой «идёт обработка» по вопросу. Одна
 * логика у списка повестки и у отдельной страницы вопроса.
 */
export function useAgendaBoard() {
  const route = useRoute();
  const processor = useDecisionProcessor();
  const agendaStore = useAgendaStore();
  const coopname = () => route.params.coopname as string;

  const decisions = computed(() => processor.decisions.value);
  const processingActions = ref<Record<number, AgendaActionKind | null>>({});

  // Состояние обработки проставляется заменой объекта: так его видит реактивность.
  const setProcessingAction = (decision_id: number, kind: AgendaActionKind | null) => {
    processingActions.value = { ...processingActions.value, [decision_id]: kind };
  };
  const processingActionOf = (decision_id: number | string): AgendaActionKind | null =>
    processingActions.value[Number(decision_id)] ?? null;
  const isProcessing = (decision_id: number | string) => Boolean(processingActionOf(decision_id));

  // Дозагрузка повестки после действия. Наложение запросов и ошибку гасит
  // store.refresh. Ошибка обновления пайщику не показывается: список — фоновая
  // вещь, и его сбой не означает, что голос не прошёл.
  const refreshAgendaQuietly = () => agendaStore.refresh({ coopname: coopname() });

  // Живая повестка: голос члена совета, новый вопрос, утверждение или отклонение
  // меняют soviet::decisions, смена состава совета — soviet::boards.
  const live = useLiveReload(
    [liveTable(SovietContract, SovietContract.Tables.Decisions), liveTable(SovietContract, SovietContract.Tables.Boards)],
    refreshAgendaQuietly,
  );

  /** Действие по вопросу с отметкой обработки: ошибка показывается, успех перечитывает повестку. */
  async function act(
    row: IAgenda,
    kind: AgendaActionKind,
    action: (row: IAgenda) => Promise<unknown>,
    successText: string,
  ): Promise<boolean> {
    const decision_id = Number(row.table.id);
    if (processingActions.value[decision_id]) return false;
    setProcessingAction(decision_id, kind);
    try {
      await action(row);
    } catch (e) {
      FailAlert(e);
      setProcessingAction(decision_id, null);
      return false;
    }
    SuccessAlert(successText);
    // Ответ мутации приходит, когда узел разобрал её блок: перечитанная повестка уже изменена.
    await live.refresh();
    setProcessingAction(decision_id, null);
    return true;
  }

  const onAuthorizeDecision = (row: IAgenda) =>
    act(row, 'authorize', processor.authorizeAndExecuteDecision, t('cooperative.listOfAgendaQuestions.approvedSuccess'));
  // Отклонённое решение контракт стирает — повестка перечитывается без него.
  // Пояснение председателя (необязательное) хранится на узле и показывается тем, кого касается решение.
  const onDeclineDecision = (row: IAgenda, reason = '') =>
    act(row, 'decline', (r) => processor.declineDecision(r, reason), t('cooperative.listOfAgendaQuestions.rejectedSuccess'));
  // Голос вопрос из повестки не убирает: он остаётся с отметкой голоса.
  const { onVoteFor, onVoteAgainst } = voteButtons(processor, act);

  /** Первая загрузка повестки экрана; сбой показывается сообщением. */
  const load = () => processor.loadDecisions(coopname()).catch(FailAlert);

  return {
    decisions,
    loading: processor.loading,
    processingActions,
    processingActionOf,
    isProcessing,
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
