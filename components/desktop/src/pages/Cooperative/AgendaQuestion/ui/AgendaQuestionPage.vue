<template lang="pug">
.agenda-question-page
  CardListSkeleton(v-if='firstLoad || (loading && !question)', :count='1')

  //- Вопроса в повестке нет: совет его уже решил либо срок вопроса вышел.
  EmptyState(
    v-else-if='!question',
    :title='$t("cooperative.agendaQuestionPage.goneTitle", { id: questionId })',
    :body='$t("cooperative.agendaQuestionPage.goneBody")'
  )
    template(#icon)
      q-icon(name='how_to_vote', size='48px')
    template(#action)
      BaseButton.q-mt-md(variant='secondary', @click='goBack') {{ $t('cooperative.agendaQuestionPage.backToAgenda') }}

  //- Единая рабочая раскладка во всю ширину: слева одна карточка (суть, документы
  //- и обсуждение), справа закреплённая панель решения совета с единственной главной кнопкой.
  .agenda-question-page__layout(v-else)
    BaseCard.agenda-question-page__main(variant='default')
      .agenda-question-page__crumb-row
        BackLink(:label='$t("cooperative.agendaQuestionPage.backToAgenda")', @click='goBack')

      h1.agenda-question-page__title {{ title }}

      component.agenda-question-page__info(v-if='infoComponent', :is='infoComponent', :agenda='question')

      .agenda-question-page__documents
        ComplexDocument(:documents='question.documents', collapsible)

      //- Обсуждение внутри той же карточки через волосяной разделитель (якорь #discussion для ссылок из уведомлений).
      section#discussion.agenda-question-page__discussion(ref='discussionSectionRef')
        .agenda-question-page__discussion-head
          h2.agenda-question-page__discussion-title {{ $t('questions.discussion.title') }}
          BaseCounter(
            v-if='unreadCommentsCount > 0',
            :value='unreadCommentsCount',
            variant='accent'
          )
          BaseCounter(
            v-else-if='commentsCount > 0',
            :value='commentsCount',
            variant='neutral'
          )
        QuestionDiscussion(:decision-id='Number(question.table.id)')

    //- Закреплённая правая панель: статус один раз, голосование, главное действие председателя и сводка фактов.
    aside.agenda-question-page__sidebar
      BaseCard(variant='default')
        .agenda-question-page__side-head
          span.agenda-question-page__side-title {{ $t('questions.questionPage.decisionPanelTitle') }}
          BaseBadge(:variant='statusBadge.variant') {{ statusBadge.label }}

        .agenda-question-page__side-voting
          VotingButtons(
            :decision='question.table',
            :is-rejected='isRejected',
            :is-voted-for='isVotedFor',
            :is-voted-against='isVotedAgainst',
            :is-voted-any='isVotedAny',
            :processing-action='processingActionOf(question.table.id)',
            @vote-for='onVoteFor(question)',
            @vote-against='onVoteAgainst(question)'
          )

        .agenda-question-page__side-action(v-if='session.isChairman')
          ChairmanDecisionButton(
            :agenda='question',
            block,
            :is-processing='isChairmanAction(processingActionOf(question.table.id))',
            :disabled='isVotingAction(processingActionOf(question.table.id))',
            @authorize='onAuthorizeDecision(question)',
            @decline='onDeclineDecision(question, $event)'
          )

        .agenda-question-page__side-facts
          DataRow(
            :label='$t("questions.questionPage.factNumber")',
            :value='`№ ${question.table.id}`',
            align='spread',
            mono,
            copyable
          )
          DataRow(
            :label='$t("questions.questionPage.factApplicant")',
            :value='applicant',
            align='spread'
          )
          DataRow(
            :label='$t("questions.questionPage.factExpires")',
            :value='formatToFromNow(question.table.expired_at)',
            align='spread'
          )
          DataRow(
            v-if='commentsCount > 0',
            :label='$t("questions.questionPage.factMessages")',
            :value='commentsCount',
            align='spread'
          )
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { BaseBadge, BaseButton, BaseCard, BaseCounter, CardListSkeleton, EmptyState } from '@coopenomics/ui-kit';
import type { BaseBadgeVariant } from '@coopenomics/ui-kit';
import { BackLink, DataRow } from 'src/shared/ui/domain';
import { ComplexDocument } from 'src/shared/ui/ComplexDocument';
import { useFirstLoad } from 'src/shared/lib/composables';
import { formatToFromNow } from 'src/shared/lib/utils/dates/formatToFromNow';
import { decisionFactory } from 'src/shared/lib/decision-factory';
import { isChairmanAction, isVotingAction } from 'src/entities/Agenda/lib/vote';
import { useSessionStore } from 'src/entities/Session';
import { useAgendaBoard } from 'src/processes/process-decisions/agenda-board';
import {
  ChairmanDecisionButton,
  QuestionDiscussion,
  VotingButtons,
  applicantNameOf,
  isQuestionRejected,
  questionTitleOf,
} from 'src/widgets/Questions';
import { t } from 'src/shared/i18n';

/**
 * Отдельная страница вопроса повестки совета. Единая рабочая композиция
 * во всю ширину рабочей области: слева одна карточка (суть, документы и
 * обсуждение), справа закреплённая панель голосования и решения председателя.
 */
const route = useRoute();
const router = useRouter();
const session = useSessionStore();

const questionId = computed(() => String(route.params.id ?? ''));
const numericQuestionId = (): number | null => {
  const parsed = Number(route.params.id);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

// realtime: живое обновление одного вопроса повестки и счётчиков обсуждения — в useAgendaBoard({ decisionId })
const { decisions, loading, processingActionOf, isVotedFor, isVotedAgainst, isVotedAny, onAuthorizeDecision, onDeclineDecision, onVoteFor, onVoteAgainst, load } = useAgendaBoard({
  decisionId: numericQuestionId,
});
const firstLoad = useFirstLoad(loading);

const question = computed(() => decisions.value.find((d) => String(d.table.id) === questionId.value) ?? null);
const discussionSectionRef = ref<HTMLElement | null>(null);

const title = computed(() => (question.value ? questionTitleOf(question.value) : ''));
const applicant = computed(() => (question.value ? applicantNameOf(question.value) : ''));
const isRejected = computed(() => (question.value ? isQuestionRejected(question.value) : false));
const commentsCount = computed(() => Number(question.value?.comments_count ?? 0));
const unreadCommentsCount = computed(() => Number(question.value?.unread_comments_count ?? 0));

const infoComponent = computed(() => {
  const type = question.value?.table?.type;
  return type ? decisionFactory.getInfoComponent(type) : null;
});

const statusBadge = computed<{ label: string; variant: BaseBadgeVariant }>(() => {
  if (isRejected.value) {
    return { label: t('questions.questionPage.statusRejected'), variant: 'neg' };
  }
  if (question.value?.table?.approved) {
    return { label: t('questions.questionPage.statusApproved'), variant: 'pos' };
  }
  return { label: t('questions.questionPage.statusPending'), variant: 'neutral' };
});

function goBack(): void {
  void router.push({ name: 'agenda', params: { coopname: route.params.coopname } });
}

watch(questionId, () => {
  void load();
}, { immediate: true });

watch(
  [() => Boolean(question.value), () => route.hash],
  ([loaded, hash]) => {
    if (!loaded || hash !== '#discussion') return;
    void nextTick(() => {
      const target = discussionSectionRef.value ?? document.getElementById('discussion');
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  },
  { immediate: true },
);
</script>

<style lang="scss" scoped>
.agenda-question-page {
  width: 100%;
  padding: var(--p-6);
}

.agenda-question-page__layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 312px;
  align-items: start;
  gap: var(--p-5);
}

.agenda-question-page__crumb-row {
  display: flex;
  align-items: center;
  margin-bottom: var(--p-3);
  font-size: var(--p-fs-body-sm);
}

.agenda-question-page__title {
  margin: 0;
  font-size: var(--p-fs-h1);
  line-height: var(--p-lh-h1);
  font-weight: 600;
  letter-spacing: var(--p-ls-h1);
  color: var(--p-ink);
  overflow-wrap: anywhere;
}

.agenda-question-page__info {
  margin-top: var(--p-4);
}

.agenda-question-page__documents {
  margin-top: var(--p-4);
}

/* Обсуждение — продолжение той же карточки через тонкий волосяной разделитель */
.agenda-question-page__discussion {
  margin-top: var(--p-6);
  padding-top: var(--p-5);
  border-top: 1px solid var(--p-line);
}

.agenda-question-page__discussion-head {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  margin-bottom: var(--p-3);
}

.agenda-question-page__discussion-title {
  margin: 0;
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  font-weight: 600;
  color: var(--p-ink-2);
}

/* Закреплённая правая панель решения совета */
.agenda-question-page__sidebar {
  position: sticky;
  top: var(--p-5);
}

.agenda-question-page__side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  margin-bottom: var(--p-4);
}

.agenda-question-page__side-title {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  font-weight: 600;
  color: var(--p-ink-2);
}

.agenda-question-page__side-voting {
  padding: var(--p-2) 0 var(--p-3);
}

.agenda-question-page__side-action {
  margin-top: var(--p-2);
}

.agenda-question-page__side-facts {
  margin-top: var(--p-4);
  padding-top: var(--p-3);
  border-top: 1px solid var(--p-line);
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

@media (max-width: 960px) {
  .agenda-question-page {
    padding: var(--p-4);
  }
  .agenda-question-page__layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .agenda-question-page__sidebar {
    position: static;
  }
}
</style>
