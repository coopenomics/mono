<template lang="pug">
.question-card
  //- Строка вопроса открывает подробности в правом дроуэре (канон вместо
  //- раскрывающихся списков). Кнопки голосования и номер — свои действия.
  .question-card__row(@click='openDetails')
    //- Идентификатор вопроса (клик копирует номер).
    button.question-card__id-avatar(type='button', @click.stop='copyId')
      | № {{ agenda.table.id }}
      q-tooltip {{ $t('questions.questionCard.copyIdTooltip', { id: agenda.table.id }) }}

    .question-card__main
      .question-card__title {{ documentTitle }}
      .question-card__applicant {{ applicantName }}

    //- Кнопки голосования — прижаты к правому краю строки.
    .question-card__voting(@click.stop)
      VotingButtons(
        :decision='agenda.table',
        :is-rejected='isRejected',
        :is-voted-for='isVotedFor',
        :is-voted-against='isVotedAgainst',
        :is-voted-any='isVotedAny',
        :processing-action='processingAction',
        @vote-for='$emit("vote-for")',
        @vote-against='$emit("vote-against")'
      )

  //- Нижняя полоска: срок слева, действия справа — «Обсудить», «Подробнее» у всех,
  //- утверждение или отклонение у председателя.
  .question-card__footer(@click.stop)
    span.question-card__expires {{ $t('questions.questionCard.expiresIn', { fromNow: formatToFromNow(agenda.table.expired_at) }) }}
    .question-card__actions
      .question-card__links
        BaseButton(
          variant='ghost',
          size='sm',
          :aria-label='discussionAriaLabel',
          @click='openDiscussion'
        )
          q-icon.q-mr-xs(name='chat_bubble_outline', size='16px')
          BaseCounter(v-if='unreadCommentsCount > 0', :value='unreadCommentsCount', variant='accent')
          BaseCounter(v-else-if='commentsCount > 0', :value='commentsCount', variant='neutral')
          template(v-else) {{ $t('questions.questionCard.discuss') }}
          q-tooltip(v-if='commentsCount > 0') {{ discussionTooltip }}
        BaseButton(variant='ghost', size='sm', @click='openDetails')
          q-icon.q-mr-xs(name='open_in_new', size='16px')
          | {{ $t('questions.questionCard.details') }}
      ChairmanDecisionButton(:agenda='agenda', :is-processing='isChairmanProcessing', :disabled='isVotingProcessing', @authorize='$emit("authorize")', @decline='(reason) => $emit("decline", reason)')

  //- Подробности вопроса и обсуждение в правом дроуэре единым потоком без
  //- лишних переключений: сведения и документы сверху, ниже — лента обсуждения.
  DetailsDrawer(
    v-model='detailsOpen',
    :title='$t(`questions.questionCard.detailsTitle`, { id: agenda.table.id })',
    :width='720'
  )
    template(#actions)
      BaseButton(variant='ghost', size='sm', :aria-label='$t("questions.questionCard.openFullPageAriaLabel")', @click='openFullPage')
        template(#icon-left)
          q-icon(name='open_in_full', size='16px')
        | {{ $t('questions.questionCard.openFullPageButton') }}
    .question-card__details
      QuestionDetails(:agenda='agenda')

      section.question-card__drawer-discussion(ref='drawerDiscussionSectionRef')
        .question-card__drawer-discussion-head
          h3.question-card__drawer-discussion-title {{ $t('questions.discussion.title') }}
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
        QuestionDiscussion(
          ref='drawerDiscussionRef',
          :decision-id='Number(agenda.table.id)'
        )

    //- Голосовать и утверждать можно, не закрывая подробности.
    template(#footer)
      .question-card__drawer-footer
        VotingButtons(
          :decision='agenda.table',
          :is-rejected='isRejected',
          :is-voted-for='isVotedFor',
          :is-voted-against='isVotedAgainst',
          :is-voted-any='isVotedAny',
          :processing-action='processingAction',
          @vote-for='$emit("vote-for")',
          @vote-against='$emit("vote-against")'
        )
        ChairmanDecisionButton(:agenda='agenda', :is-processing='isChairmanProcessing', :disabled='isVotingProcessing', @authorize='$emit("authorize")', @decline='(reason) => $emit("decline", reason)')
</template>

<script setup lang="ts">
import { computed, nextTick, onDeactivated, ref, type PropType } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { copyToClipboard } from 'quasar';
import { formatToFromNow } from 'src/shared/lib/utils/dates/formatToFromNow';
import type { IAgenda } from 'src/entities/Agenda/model';
import { type AgendaActionKind, isChairmanAction, isVotingAction } from 'src/entities/Agenda/lib/vote';
import { BaseButton, BaseCounter } from '@coopenomics/ui-kit';
import { DetailsDrawer } from 'src/shared/ui/domain';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { t } from 'src/shared/i18n';
import { VotingButtons } from '../VotingButtons';
import { ChairmanDecisionButton } from '../ChairmanDecisionButton';
import { QuestionDetails } from '../QuestionDetails';
import { QuestionDiscussion } from '../QuestionDiscussion';
import { AGENDA_QUESTION_ROUTE, applicantNameOf, isQuestionRejected, questionTitleOf } from '../../model';

const props = defineProps({
  agenda: {
    type: Object as () => IAgenda,
    required: true,
  },
  processingAction: {
    type: String as PropType<AgendaActionKind | null>,
    default: null,
  },
  isVotedFor: {
    type: Function,
    required: true,
  },
  isVotedAgainst: {
    type: Function,
    required: true,
  },
  isVotedAny: {
    type: Function,
    required: true,
  },
});

defineEmits(['authorize', 'decline', 'vote-for', 'vote-against']);

const route = useRoute();
const router = useRouter();

const isRejected = computed(() => isQuestionRejected(props.agenda));
const isChairmanProcessing = computed(() => isChairmanAction(props.processingAction));
const isVotingProcessing = computed(() => isVotingAction(props.processingAction));
const documentTitle = computed(() => questionTitleOf(props.agenda));
const applicantName = computed(() => applicantNameOf(props.agenda));

const commentsCount = computed(() => Number(props.agenda.comments_count ?? 0));
const unreadCommentsCount = computed(() => Number(props.agenda.unread_comments_count ?? 0));

const discussionTooltip = computed(() =>
  unreadCommentsCount.value > 0
    ? t('questions.questionCard.discussionUnreadTooltip', {
        unread: unreadCommentsCount.value,
        total: commentsCount.value,
      })
    : t('questions.questionCard.discussionCountTooltip', { total: commentsCount.value }),
);

const discussionAriaLabel = computed(() =>
  commentsCount.value > 0 ? discussionTooltip.value : t('questions.questionCard.discuss'),
);

// Состояние раскрытия — локальное для каждой карточки.
const detailsOpen = ref(false);
const drawerDiscussionSectionRef = ref<HTMLElement | null>(null);
const drawerDiscussionRef = ref<{ focusInput?: () => void } | null>(null);

const openDetails = () => {
  detailsOpen.value = true;
};
const openDiscussion = () => {
  detailsOpen.value = true;
  void nextTick(() => {
    drawerDiscussionSectionRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    drawerDiscussionRef.value?.focusInput?.();
  });
};

/** Тот же вопрос на отдельной странице: на всю ширину и со своим адресом. */
function openFullPage(): void {
  detailsOpen.value = false;
  void router.push({ name: AGENDA_QUESTION_ROUTE, params: { coopname: route.params.coopname, id: String(props.agenda.table.id) } });
}

// Страница списка кэшируется через keepAlive: закрываем панель при уходе со списка.
onDeactivated(() => {
  detailsOpen.value = false;
});

// Копирование идентификатора вопроса по клику на плашку с номером.
const copyId = async () => {
  try {
    await copyToClipboard(String(props.agenda.table.id));
    SuccessAlert(t('questions.questionCard.copied'));
  } catch {
    FailAlert(t('questions.questionCard.copyFailed'));
  }
};
</script>

<style lang="scss" scoped>
.question-card {
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  box-shadow: var(--p-shadow-card);
  overflow: hidden;
  transition: border-color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.question-card:hover {
  border-color: var(--p-line-2, var(--p-line-1));
}

.question-card__row {
  display: flex;
  align-items: flex-start;
  gap: var(--p-3, 12px);
  padding: var(--p-4, 16px) var(--p-5, 20px);
  cursor: pointer;
  transition: background-color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.question-card__row:hover {
  background: var(--p-surface-2);
}

/* Нейтральная моноширинная метка номера вопроса (паттерн Linear) */
.question-card__id-avatar {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 9px;
  margin-top: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-xs, 6px);
  background: var(--p-surface-2);
  color: var(--p-ink-2);
  font-family: var(--p-mono);
  font-size: var(--p-fs-meta, 12px);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--p-dur-fast, 120ms) var(--p-ease-standard),
    border-color var(--p-dur-fast, 120ms) var(--p-ease-standard),
    color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.question-card__id-avatar:hover {
  background: var(--p-primary-soft);
  border-color: var(--p-primary);
  color: var(--p-primary);
}

.question-card__main {
  flex: 1 1 auto;
  min-width: 0;
}
.question-card__title {
  font-size: var(--p-fs-h3, 15px);
  font-weight: 600;
  line-height: 1.4;
  color: var(--p-ink);
  overflow-wrap: anywhere;
}
.question-card__applicant {
  margin-top: 2px;
  font-size: var(--p-fs-meta, 12px);
  color: var(--p-ink-2);
}
.question-card__expires {
  font-size: var(--p-fs-meta, 12px);
  color: var(--p-ink-3);
  white-space: nowrap;
}

/* Кнопки голосования — у правого края, отдельная зона действий */
.question-card__voting {
  flex: 0 0 auto;
  cursor: default;
}

/* Нижняя полоска: срок слева, «Утвердить» справа */
.question-card__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3, 12px);
  padding: var(--p-3, 12px) var(--p-5, 20px);
  border-top: 1px solid var(--p-line);
}
.question-card__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2, 8px);
}
.question-card__links {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1, 4px);
}

/* Подробности и обсуждение вопроса в дроуэре единым потоком (DetailsDrawer держит собственный padding) */
.question-card__details {
  padding: 0;
}
.question-card__drawer-discussion {
  margin-top: var(--p-5, 20px);
  padding-top: var(--p-4, 16px);
  border-top: 1px solid var(--p-line);
}
.question-card__drawer-discussion-head {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  margin-bottom: var(--p-3, 12px);
}
.question-card__drawer-discussion-title {
  margin: 0;
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body-sm, 1.5);
  font-weight: 600;
  color: var(--p-ink-2);
}
.question-card__drawer-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3, 12px);
}

/* На узких экранах кнопки голосования переносятся под заголовок */
@media (max-width: 768px) {
  .question-card__row {
    flex-wrap: wrap;
    padding: var(--p-4, 16px);
  }
  .question-card__main {
    flex: 1 1 70%;
  }
  .question-card__voting {
    order: 4;
    flex: 1 1 100%;
    margin-top: var(--p-1, 4px);
  }
  /* Срок — отдельной строкой, вторичные ссылки слева и «Утвердить» справа */
  .question-card__footer {
    flex-wrap: wrap;
    padding: var(--p-3, 12px) var(--p-4, 16px);
  }
  .question-card__actions {
    flex: 1 1 100%;
    justify-content: space-between;
  }
}
</style>
