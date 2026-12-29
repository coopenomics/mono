<template lang="pug">
BaseDialog.meet-restart(
  v-model='show',
  :title='$t("meet.restartMeetForm.title")',
  :maximized='true',
  :close-on-backdrop='false',
  :close-on-escape='false'
)
  .meet-restart__col
    p.meet-restart__intro
      | {{ $t('meet.restartMeetForm.introLine1') }}
      | {{ $t('meet.restartMeetForm.introLine2') }}

    BaseForm.meet-restart__form(@submit='handleSubmit')
      .meet-restart__subtitle {{ $t('meet.restartMeetForm.introLine3') }}

      UserSearchSelector(
        v-model='formData.new_presider',
        :label='$t("meet.restartMeetForm.presiderLabel")',
        outlined,
        :rules='[(val) => !!val || $t("meet.restartMeetForm.requiredField")]'
      )

      UserSearchSelector(
        v-model='formData.new_secretary',
        :label='$t("meet.restartMeetForm.secretaryLabel")',
        outlined,
        :rules='[(val) => !!val || $t("meet.restartMeetForm.requiredField")]'
      )

      .meet-restart__dates
        BaseInput(
          v-model='formData.new_open_at',
          :label='$t(`meet.restartMeetForm.openAtLabel`, { timezone: timezoneLabel })',
          type='datetime-local',
          stack-label,
          :rules='[(val) => !!val || $t("meet.restartMeetForm.requiredField")]'
        )
        BaseInput(
          v-model='formData.new_close_at',
          :label='$t(`meet.restartMeetForm.closeAtLabel`, { timezone: timezoneLabel })',
          type='datetime-local',
          stack-label,
          :rules='[(val) => !!val || $t("meet.restartMeetForm.requiredField")]'
        )

      BaseInput(
        v-model='formData.details',
        :label='$t("meet.restartMeetForm.detailsLabel")',
        type='textarea',
        autogrow,
        :maxlength='maxMeetDetailsLength',
        counter,
        :rules='[validateMeetDetailsLength]'
      )

      .meet-restart__agenda-title {{ $t('meet.restartMeetForm.agendaListTitle') }}

      template(v-if='meetStore.currentMeet?.processing?.questions?.length')
        .meet-form-agenda-item(
          v-for='(question, index) in meetStore.currentMeet.processing.questions',
          :key='index'
        )
          .row.items-start.no-wrap
            .col-auto.q-mr-md
              AgendaNumberAvatar(:number='index + 1')
            .col.min-w-0
              .meet-form-agenda-title {{ question.title }}
              .meet-form-field-row.q-mb-xs
                span.meet-form-field-label {{ $t('meet.restartMeetForm.decisionLabel') }}
                span.meet-form-field-text {{ question.decision }}
              .meet-form-field-row
                span.meet-form-field-label {{ $t('meet.restartMeetForm.contextLabel') }}
                span.meet-form-field-text(
                  v-if='question.context',
                  v-html='parseLinks(question.context)'
                )
                span.meet-form-field-text(v-else) —

      BaseBanner.meet-restart__empty(v-else)
        | {{ $t('meet.restartMeetForm.agendaEmpty') }}

  template(#footer)
    .meet-restart__foot
      BaseButton(
        variant='ghost',
        :disabled='loading',
        @click='$emit("update:modelValue", false)'
      ) {{ $t('common.action.cancel') }}
      q-space
      BaseButton(
        variant='primary',
        :loading='loading',
        :disabled='!meetStore.currentMeet?.processing?.questions?.length',
        @click='handleSubmit'
      ) {{ $t('meet.restartMeetForm.submit') }}
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { BaseBanner, BaseButton, BaseDialog, BaseForm, BaseInput } from '@coopenomics/ui-kit';
import { useMeetStore } from 'src/entities/Meet';
import {
  getCurrentLocalDateForForm,
  convertLocalDateToUTC,
  getTimezoneLabel,
  getFutureDateForForm,
} from 'src/shared/lib/utils/dates/timezone';
import { env } from 'src/shared/config/Environment';
import { AgendaNumberAvatar } from 'src/shared/ui/AgendaNumberAvatar';
import { UserSearchSelector } from 'src/shared/ui';
import { parseLinks } from 'src/shared/lib/utils';
import { t } from 'src/shared/i18n';

const maxMeetDetailsLength = 10000;
const validateMeetDetailsLength = (val: string | null | undefined): true | string =>
  !val || val.length <= maxMeetDetailsLength || t('meet.restartMeetForm.detailsMaxLength', { max: maxMeetDetailsLength });

const props = defineProps<{
  modelValue: boolean;
  loading?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'restart', data: any): void;
}>();

// Пока идёт перезапуск собрания, окно не закрывается крестиком.
const show = computed({
  get: () => props.modelValue,
  set: (value: boolean) => {
    if (!value && props.loading) return;
    emit('update:modelValue', value);
  },
});

const meetStore = useMeetStore();

// Название часового пояса для отображения в лейблах
const timezoneLabel = getTimezoneLabel();

// Форма для перезапуска собрания
const formData = reactive(
  env.NODE_ENV === 'development'
    ? {
        new_presider: '',
        new_secretary: '',
        new_open_at: getCurrentLocalDateForForm(0.17),
        new_close_at: getCurrentLocalDateForForm(1),
        details: '',
      }
    : {
        new_presider: '',
        new_secretary: '',
        new_open_at: getFutureDateForForm(15, 6, 0),
        new_close_at: getFutureDateForForm(18, 12, 0),
        details: '',
      },
);

// Сброс формы при открытии диалога
watch(
  () => props.modelValue,
  (newVal) => {
    if (newVal) {
      // Предзаполняем текущими данными собрания
      const currentMeet = meetStore.currentMeet;
      if (currentMeet?.processing?.meet) {
        formData.new_presider = currentMeet.processing.meet.presider;
        formData.new_secretary = currentMeet.processing.meet.secretary;
      }

      formData.details = currentMeet?.pre?.details?.trim() ? currentMeet.pre.details : '';

      if (env.NODE_ENV === 'development') {
        formData.new_open_at = getCurrentLocalDateForForm(0.17);
        formData.new_close_at = getCurrentLocalDateForForm(1);
      } else {
        formData.new_open_at = getFutureDateForForm(15, 6, 0);
        formData.new_close_at = getFutureDateForForm(18, 12, 0);
      }
    }
  },
);

const handleSubmit = () => {
  const meet = meetStore.currentMeet;
  if (!meet) return;

  // Проверяем наличие вопросов повестки
  if (!meet.processing?.questions || meet.processing.questions.length === 0) {
    return;
  }

  // Конвертируем локальные даты в UTC для отправки в блокчейн
  const dataToSend = {
    new_presider: formData.new_presider,
    new_secretary: formData.new_secretary,
    new_open_at: convertLocalDateToUTC(formData.new_open_at),
    new_close_at: convertLocalDateToUTC(formData.new_close_at),
    details: formData.details.trim(),
    agenda_points: meet.processing.questions.map((q) => ({
      title: q.title,
      context: q.context,
      decision: q.decision,
    })),
  };

  emit('restart', dataToSend);
};
</script>

<style lang="scss" scoped>
.meet-restart__col {
  width: 100%;
  max-width: 800px;
  margin: 0 auto;
}
.meet-restart__intro {
  margin: 0 0 var(--p-5, 20px);
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body, 1.55);
  color: var(--p-ink-2);
}
.meet-restart__subtitle {
  font-size: var(--p-fs-h3, 15px);
  font-weight: 600;
  color: var(--p-ink);
}
.meet-restart__dates {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--p-3, 12px);
}
@media (max-width: 600px) {
  .meet-restart__dates {
    grid-template-columns: 1fr;
  }
}
.meet-restart__agenda-title {
  font-size: var(--p-fs-h3, 15px);
  font-weight: 600;
  color: var(--p-ink);
}
.meet-restart__empty {
  text-align: center;
}
.meet-form-agenda-item {
  padding: var(--p-4, 16px);
  background-color: var(--p-surface-2);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md, 12px);
}
.meet-form-agenda-title {
  margin-bottom: var(--p-3, 12px);
  font-size: var(--p-fs-body, 14px);
  font-weight: 600;
  color: var(--p-ink);
  overflow-wrap: anywhere;
}
.meet-form-field-label {
  display: block;
  margin-bottom: 2px;
  font-size: var(--p-fs-meta, 12px);
  color: var(--p-ink-2);
}
.meet-form-field-text {
  display: block;
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body, 1.55);
  color: var(--p-ink-1);
  overflow-wrap: anywhere;
}
.meet-form-field-text :deep(a) {
  word-break: break-word;
}
/* ===== Подвал: базовую рамку и отступы даёт BaseDialog ===== */
.meet-restart__foot {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  width: 100%;
}
</style>
