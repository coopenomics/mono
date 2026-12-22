<template lang="pug">
//- Правая панель записи журнала верификации: сведения сверки, история решения,
//- снимки паспорта и принятие решения советом (утвердить / отклонить).
DetailsDrawer(
  :model-value='modelValue',
  :title='drawerTitle',
  :width='520',
  resizable,
  storage-key='soviet:verifications:drawer-width',
  @update:model-value='(value) => emit("update:modelValue", value)'
)
  .review-drawer(v-if='review')
    .review-drawer__hero
      .review-drawer__meta
        AccountBadge(:account-name='review.username', size='sm')
      .review-drawer__badges
        BaseBadge(:variant='statusView.variant') {{ statusView.label }}

    section.review-drawer__section
      h4.review-drawer__section-title {{ $t('verification.verificationReviewDialog.detailsSection') }}
      .review-drawer__rows
        DataRow(
          :label='$t("verification.verificationReviewDialog.verifiedByLabel")',
          :value='verificatorName',
          align='spread'
        )
        DataRow(
          :label='$t("verification.verificationReviewDialog.placeLabel")',
          :value='placeName',
          align='spread'
        )
        DataRow(
          :label='$t("verification.verificationReviewDialog.dateLabel")',
          :value='formatDateToHumanDateTime(review.created_at)',
          align='spread'
        )

    section.review-drawer__section(v-if='review.decided_by')
      h4.review-drawer__section-title {{ $t('verification.verificationReviewDialog.decisionSection') }}
      .review-drawer__rows
        DataRow(
          :label='$t("verification.verificationReviewDialog.decidedByLabel")',
          :value='decidedByName',
          align='spread'
        )
        DataRow(
          v-if='review.decided_at',
          :label='$t("verification.verificationReviewDialog.decidedAtLabel")',
          :value='formatDateToHumanDateTime(review.decided_at)',
          align='spread'
        )
        DataRow(
          v-if='review.decision_reason',
          :label='$t("verification.verificationReviewDialog.rejectReasonLabel")',
          :value='review.decision_reason',
          align='vertical'
        )

    section.review-drawer__section(v-if='isPending')
      h4.review-drawer__section-title {{ $t('verification.verificationReviewDialog.photosTitle') }}
      .review-drawer__grid(v-if='loadingPhotos')
        q-skeleton(type='rect', height='160px')
        q-skeleton(type='rect', height='160px')
      .review-drawer__grid(v-else-if='photos.length')
        a.review-drawer__photo(
          v-for='photo in photos',
          :key='photo.storage_key',
          :href='photo.read_url',
          target='_blank',
          rel='noopener'
        )
          img(:src='photo.read_url', :alt='$t("verification.verificationReviewDialog.photoAlt", { username: review.username })')
      .review-drawer__empty(v-else) {{ $t('verification.verificationReviewDialog.photosUnavailable') }}

    section.review-drawer__section(v-if='isPending')
      BaseInput(
        v-model='reason',
        :label='$t("verification.verificationReviewDialog.rejectReasonLabel")',
        :hint='$t("verification.verificationReviewDialog.rejectReasonHint")',
        :disabled='busy'
      )

  template(#footer, v-if='review && isPending')
    .review-drawer__footer
      BaseButton(variant='danger', size='sm', :loading='busy', :disabled='!reason.trim()', @click='onReject')
        template(#icon-left)
          q-icon(name='person_off', size='16px')
        | {{ $t('verification.verificationReviewDialog.reject') }}
      BaseButton(variant='primary', size='sm', :loading='busy', @click='onApprove')
        template(#icon-left)
          q-icon(name='how_to_reg', size='16px')
        | {{ $t('verification.verificationReviewDialog.approve') }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { BaseBadge, BaseButton, BaseInput, DataRow, DetailsDrawer } from '@coopenomics/ui-kit';
import { AccountBadge } from 'src/shared/ui/domain';
import { formatDateToHumanDateTime } from 'src/shared/lib/utils/dates';
import { useLiveReload } from 'src/shared/lib/realtime';
import type { IVerificationReview, IVerificationReviewPhoto } from '../api';
import { verificationReviewStatusView } from '../model';
import { t } from 'src/shared/i18n';

const props = defineProps<{
  modelValue: boolean;
  review: IVerificationReview | null;
  fullName?: string;
  verificatorName?: string;
  decidedByName?: string;
  placeName?: string;
  busy?: boolean;
  loadPhotos: (reviewId: string) => Promise<IVerificationReviewPhoto[]>;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'approve', reviewId: string): void;
  (e: 'reject', reviewId: string, reason: string): void;
}>();

const photos = ref<IVerificationReviewPhoto[]>([]);
const loadingPhotos = ref(false);
const reason = ref('');

const reviewId = computed(() => props.review?.id ?? '');
const isPending = computed(() => props.review?.status === Zeus.VerificationReviewStatus.Pending);

const drawerTitle = computed(() =>
  props.review
    ? props.fullName || props.review.username
    : t('verification.verificationReviewDialog.title'),
);

const statusView = computed(() =>
  verificationReviewStatusView(props.review?.status ?? ''),
);

let photoRequestSeq = 0;

const refreshPhotos = async (): Promise<void> => {
  const id = reviewId.value;
  const reqSeq = ++photoRequestSeq;
  if (!props.modelValue || !id || !isPending.value) {
    photos.value = [];
    loadingPhotos.value = false;
    return;
  }
  loadingPhotos.value = true;
  try {
    const loaded = await props.loadPhotos(id);
    if (reqSeq === photoRequestSeq && reviewId.value === id && props.modelValue) {
      photos.value = loaded;
    }
  } finally {
    if (reqSeq === photoRequestSeq) {
      loadingPhotos.value = false;
    }
  }
};

watch(
  [() => props.modelValue, reviewId, isPending],
  ([open, id, pending]) => {
    if (!open || !id || !pending) {
      photos.value = [];
      reason.value = '';
      return;
    }
    void refreshPhotos();
  },
  { immediate: true },
);

useLiveReload([{ code: 'core', table: 'verification_reviews' }], () => {
  if (props.modelValue && isPending.value) void refreshPhotos();
});

const onApprove = () => {
  if (reviewId.value) emit('approve', reviewId.value);
};

const onReject = () => {
  if (reviewId.value) emit('reject', reviewId.value, reason.value.trim());
};
</script>

<style scoped lang="scss">
.review-drawer {
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}

.review-drawer__hero {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.review-drawer__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.review-drawer__badges {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

.review-drawer__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);

  &:last-child {
    padding-bottom: 0;
    border-bottom: none;
  }
}

.review-drawer__section-title {
  margin: 0;
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink-2);
}

.review-drawer__rows {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.review-drawer__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: var(--p-2);
}

.review-drawer__photo {
  display: block;
  overflow: hidden;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-sm);
  background: var(--p-surface-2);

  img {
    display: block;
    width: 100%;
    height: 160px;
    object-fit: cover;
  }
}

.review-drawer__empty {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.review-drawer__footer {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--p-2);
  width: 100%;
}
</style>
