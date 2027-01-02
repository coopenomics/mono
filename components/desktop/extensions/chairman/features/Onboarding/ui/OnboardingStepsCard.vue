<template lang="pug">
//- Каркас загрузки вместо полноэкранного спиннера.
.onboarding(v-if="loadingState")
  BaseCard.onboarding-card
    template(#head)
      .onboarding-card__head
        q-skeleton(type="text" width="320px" height="22px")
        q-skeleton(type="text" width="160px" height="16px")
    .onboarding-list
      .onboarding-step(v-for="n in 6" :key="`skel-${n}`")
        q-skeleton(type="QAvatar" size="28px")
        .onboarding-step__content
          q-skeleton(type="text" width="44%")
          q-skeleton(type="text" width="68%")
        q-skeleton(type="QBadge" width="96px" height="24px")

//- Онбординг завершён: страница не рисуется, watch переводит на стартовую.
.onboarding(v-else-if="isOnboardingCompleted")

//- Чек-лист запуска кооператива: подсказка → карточка шагов с прогрессом.
.onboarding(v-else)
  PageHint(storage-key="chairman:onboarding:banner-dismissed")
    | {{ requiresVoskhodMembership ? $t('chairman.onboardingStepsCard.intro') : $t('chairman.onboardingStepsCard.introStandalone') }}

  BaseCard.onboarding-card
    template(#head)
      .onboarding-card__head
        .onboarding-card__title {{ $t('chairman.onboardingStepsCard.title') }}
        .onboarding-card__progress-meta
          | {{ $t('chairman.onboardingStepsCard.progressLabel', { done: doneStepsCount, total: steps.length }) }}
    template(#actions)
      BaseBadge(v-if="allAgendaDone" variant="pos")
        span.onboarding-badge
          q-icon(name="check_circle" size="14px")
          span {{ $t('chairman.onboardingStepsCard.readyToCompleteLabel') }}
      BaseBadge(v-else-if="requiresVoskhodMembership" variant="warn")
        span.onboarding-badge
          q-icon(name="schedule" size="14px")
          span {{ countdownLabel ? $t('chairman.onboardingStepsCard.deadlineLabel', { countdown: countdownLabel }) : $t('chairman.onboardingStepsCard.deadlinePendingLabel') }}

    .onboarding-progress
      .onboarding-progress__fill(:style="{ width: `${progressPercent}%` }")

    .onboarding-list
      .onboarding-step(
        v-for="(step, index) in steps"
        :key="step.key"
        :class="stepClass(index)"
      )
        .onboarding-step__index
          q-icon(v-if="step.done" name="check" size="16px")
          template(v-else) {{ index + 1 }}

        .onboarding-step__content
          .onboarding-step__title {{ step.title }}
          .onboarding-step__desc {{ step.description }}

        .onboarding-step__side
          BaseBadge(v-if="step.done" variant="pos")
            | {{ $t('chairman.onboardingStepsCard.stepDoneLabel') }}

          BaseBadge(v-else-if="step.pending" variant="warn")
            span.onboarding-badge
              q-icon(name="hourglass_empty" size="13px")
              span {{ getPendingText() }}

          template(v-else-if="showAction(index)")
            BaseButton(
              v-if="step.type === 'agenda'"
              variant="primary"
              size="sm"
              :loading="loadingAction"
              @click="openAgendaDialog(step)"
            )
              template(#icon-left)
                q-icon(name="campaign" size="15px")
              | {{ $t('chairman.onboardingStepsCard.announceCouncilMeeting') }}

            //- Последний шаг: импорт пайщиков по желанию и завершение онбординга.
            //- Завершает председатель — пункт «Онбординг» скрывается из меню.
            .onboarding-step__actions(v-else-if="step.type === 'import'")
              BaseButton(
                variant="secondary"
                size="sm"
                :disabled="loadingAction || isActionDisabled(index)"
                @click="importDialog = true"
              )
                template(#icon-left)
                  q-icon(name="upload_file" size="15px")
                | {{ $t('chairman.onboardingStepsCard.importMembersLabel') }}
              BaseButton(
                variant="primary"
                size="sm"
                :loading="loadingAction"
                :disabled="isActionDisabled(index)"
                @click="completeOnboarding"
              )
                template(#icon-left)
                  q-icon(name="flag" size="15px")
                | {{ $t('chairman.onboardingStepsCard.completeOnboardingLabel') }}
              q-tooltip(
                v-if="isActionDisabled(index)"
                anchor="top middle"
                self="bottom middle"
              ) {{ $t('chairman.onboardingStepsCard.pendingCouncilHint') }}

  BaseDialog(
    :model-value="agendaDialog.open"
    size="lg"
    :title="agendaDialog.title || $t('chairman.onboardingStepsCard.agendaProposalTitle')"
    :close-on-backdrop="!loadingAction"
    :close-on-escape="!loadingAction"
    @update:model-value="onAgendaDialogToggle"
  )
    .agenda-dialog
      .agenda-dialog__section
        .agenda-dialog__label
          q-icon(name="help_outline" size="16px")
          span {{ $t('chairman.onboardingStepsCard.agendaQuestionLabel') }}
        .agenda-dialog__question {{ agendaDialog.question }}

      .agenda-dialog__section
        .agenda-dialog__label
          q-icon(name="gavel" size="16px")
          span {{ $t('chairman.onboardingStepsCard.decisionDraftLabel') }}
        .agenda-dialog__decision
          DocumentHtmlReader(:html="agendaDialog.decision" profile="document")

    template(#footer)
      BaseButton(
        variant="ghost"
        :disabled="loadingAction"
        @click="closeAgendaDialog"
      ) {{ $t('common.action.cancel') }}
      BaseButton(
        variant="primary"
        :loading="loadingAction"
        @click="submitAgenda"
      )
        template(#icon-left)
          q-icon(name="campaign" size="15px")
        | {{ $t('chairman.onboardingStepsCard.announceSubmitLabel') }}

  ParticipantsImportDialog(v-model="importDialog")
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { SovietContract } from 'cooptypes';
import { liveTable, useLiveReload } from 'src/shared/lib/realtime';
import { ParticipantsImportDialog } from 'src/features/User/ImportParticipants/ui';
import { DocumentHtmlReader } from 'src/shared/ui/DocumentHtmlReader';
import { BaseBadge, BaseButton, BaseCard, BaseDialog, PageHint } from '@coopenomics/ui-kit';
import { useRouter } from 'vue-router';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { areOnboardingAgendaStepsDone } from 'app/extensions/chairman/shared/lib';
import { useOnboardingFlow } from '../model';
import { t } from '../../../i18n';

const {
  steps,
  requiresVoskhodMembership,
  countdownLabel,
  isOnboardingCompleted,
  loadingAction,
  loadingState,
  agendaDialog,
  init,
  loadState,
  openAgendaDialog,
  closeAgendaDialog,
  submitAgenda,
  completeOnboarding,
} = useOnboardingFlow();

const importDialog = ref(false);

const allAgendaDone = computed(() => areOnboardingAgendaStepsDone(steps.value));
const doneStepsCount = computed(() => steps.value.filter((step) => step.done).length);
const progressPercent = computed(() => {
  if (!steps.value.length) return 0;
  return Math.round((doneStepsCount.value / steps.value.length) * 100);
});

// Завершённый онбординг не открывается: кнопка «Завершить» ведёт на стартовую,
// а при прямом переходе по ссылке watch переводит на стартовую страницу стола.
const router = useRouter();
const desktopStore = useDesktopStore();
watch(
  isOnboardingCompleted,
  (completed) => {
    if (completed) desktopStore.goToDefaultPage(router);
  },
  { immediate: true },
);

const onAgendaDialogToggle = (open: boolean) => {
  if (!open) closeAgendaDialog();
};

const getPendingText = () => t('chairman.onboardingStepsCard.awaitingCouncilText');

const isPrevStarted = (index: number) => {
  if (index === 0) return true;
  const prev = steps.value[index - 1];
  if (!prev) return true;

  return prev.done || prev.pending;
};

const showAction = (index: number) => {
  const step = steps.value[index];
  if (!step) return false;
  if (step.done || step.pending) return false;
  return isPrevStarted(index);
};

const isActionDisabled = (index: number) => {
  const step = steps.value[index];
  if (!step || step.done || step.pending) return false;

  // Импорт и завершение — когда приняты все обязательные решения совета.
  if (step.type === 'import') {
    return !allAgendaDone.value;
  }

  return false;
};

const stepClass = (index: number) => {
  const step = steps.value[index];
  if (!step) return '';
  if (step.done) return 'onboarding-step--done';
  if (step.pending) return 'onboarding-step--pending';
  if (showAction(index)) return 'onboarding-step--active';
  return 'onboarding-step--upcoming';
};

onMounted(init);

// Шаги запуска кооператива живут по ленте: решение совета по повестке,
// принятые пайщики и переменные кооператива закрывают шаг без перезагрузки.
useLiveReload(
  [
    liveTable(SovietContract, SovietContract.Tables.Decisions),
    liveTable(SovietContract, SovietContract.Tables.Participants),
    { code: 'core', table: 'settings' },
  ],
  loadState,
);
</script>

<style scoped lang="scss">
.onboarding {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.onboarding-card__head {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.onboarding-card__title {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
}

.onboarding-card__progress-meta {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}

.onboarding-badge {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
}

.onboarding-progress {
  width: 100%;
  height: var(--p-1);
  border-radius: var(--p-r-pill);
  background: var(--p-surface-2);
  overflow: hidden;
  margin-bottom: var(--p-4);
}

.onboarding-progress__fill {
  height: 100%;
  border-radius: var(--p-r-pill);
  background: var(--p-primary);
  transition: width 240ms var(--p-ease-standard);
}

.onboarding-list {
  display: flex;
  flex-direction: column;
}

.onboarding-step {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--p-4);
  padding: var(--p-4) 0;
  border-top: 1px solid var(--p-line);

  &:last-child {
    padding-bottom: 0;
  }

  &--upcoming {
    .onboarding-step__title {
      color: var(--p-ink-2);
    }

    .onboarding-step__desc {
      color: var(--p-ink-3);
    }
  }
}

.onboarding-step__index {
  width: 28px;
  height: 28px;
  border-radius: var(--p-r-pill);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  color: var(--p-ink-3);

  .onboarding-step--done & {
    background: var(--p-primary);
    border-color: var(--p-primary);
    color: var(--p-surface);
  }

  .onboarding-step--active &,
  .onboarding-step--pending & {
    background: var(--p-primary-soft);
    border-color: var(--p-primary-line);
    color: var(--p-primary);
  }
}

.onboarding-step__content {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.onboarding-step__title {
  font-size: var(--p-fs-body);
  font-weight: 600;
  line-height: var(--p-lh-body);
  color: var(--p-ink);
}

.onboarding-step__desc {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body);
  color: var(--p-ink-2);
}

.onboarding-step__side {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-shrink: 0;
}

.onboarding-step__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--p-2);
}

@media (max-width: 640px) {
  .onboarding-step {
    grid-template-columns: auto minmax(0, 1fr);
    align-items: flex-start;
    gap: var(--p-3);
  }

  .onboarding-step__side {
    grid-column: 2;
    justify-content: flex-start;
  }

  .onboarding-step__actions {
    justify-content: flex-start;
  }
}

// Диалог повестки.
.agenda-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}

.agenda-dialog__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.agenda-dialog__label {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  font-size: var(--p-fs-eyebrow);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: var(--p-ls-eyebrow);
  color: var(--p-ink-3);

  .q-icon {
    color: var(--p-primary);
  }
}

.agenda-dialog__question {
  font-size: var(--p-fs-body);
  line-height: var(--p-lh-body);
  color: var(--p-ink);
}

.agenda-dialog__decision {
  padding: var(--p-4);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-sm);
  max-height: 50vh;
  overflow-y: auto;
}
</style>
