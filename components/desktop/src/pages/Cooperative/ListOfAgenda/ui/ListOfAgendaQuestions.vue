<template lang="pug">
.agenda-page
  QuestionsTable(
    :decisions='decisions',
    :loading='loading',
    :isChairman='session.isChairman',
    :format-decision-title='formatDecisionTitle',
    :is-voted-for='isVotedFor',
    :is-voted-against='isVotedAgainst',
    :is-voted-any='isVotedAny',
    :processing-actions='processingActions',
    @authorize='onAuthorizeDecision',
    @decline='onDeclineDecision',
    @vote-for='onVoteFor',
    @vote-against='onVoteAgainst'
  )
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { useSessionStore } from 'src/entities/Session';
import { CreateProjectButton } from 'src/features/Decision/CreateProject';
import { useAgendaBoard } from 'src/processes/process-decisions/agenda-board';
import { QuestionsTable } from 'src/widgets/Questions';
import { useHeaderActions } from 'src/shared/hooks';

const session = useSessionStore();

// Инжектим кнопку создания решения в заголовок повестки.
const { registerAction } = useHeaderActions();

onMounted(() => {
  registerAction({
    id: 'create-project',
    component: CreateProjectButton,
    order: 1,
  });
});

// Вопросы, их живое обновление и действия совета — общие со страницей вопроса.
// realtime: живое обновление повестки по таблицам решений и состава совета — в useAgendaBoard
const {
  decisions,
  loading,
  processingActions,
  isVotedFor,
  isVotedAgainst,
  isVotedAny,
  formatDecisionTitle,
  onAuthorizeDecision,
  onDeclineDecision,
  onVoteFor,
  onVoteAgainst,
  load,
} = useAgendaBoard();

void load();

// Опроса по таймеру здесь нет: повестка перечитывается по факту изменения —
// через WebSocket-канал ленты цепи — и сразу после своего действия (FF5-3).
</script>

<style lang="scss" scoped>
/* Полная ширина контента, как на canon-страницах документов/собраний. */
.agenda-page {
  padding: var(--p-6, 24px);
}
@media (max-width: 768px) {
  .agenda-page {
    padding: var(--p-4, 16px);
  }
}
</style>
