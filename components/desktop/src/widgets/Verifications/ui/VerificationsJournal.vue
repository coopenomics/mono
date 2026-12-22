<template lang="pug">
//- Журнал верификаций личности: кто, где и когда сверял и чем это закончилось.
//- Любая строка открывает правый DetailsDrawer со сведениями и снимками.
.verifications
  BaseBanner(v-if='pending.length', variant='info')
    template(#icon)
      q-icon(name='fact_check', size='20px')
    | {{ $t('verification.verificationsJournal.pendingBannerLine1', { count: pending.length }) }}
    | {{ $t('verification.verificationsJournal.pendingBannerLine2') }}

  template(v-if='firstLoad || reviews.length')
    BaseTable.verifications-desktop(
      :columns='columns',
      :rows='reviews',
      row-key='id',
      :loading='firstLoad',
      :skeleton-rows='6',
      :mobile-cards='false',
      clickable-rows,
      min-width='860px',
      sort-by='created_at',
      descending,
      @row-click='openReview'
    )
      template(#cell-username='{ row }')
        .verifications__who
          .verifications__name {{ participantName(row.username) || row.username }}
          .verifications__username {{ row.username }}

      template(#cell-place='{ row }')
        span.verifications__cell {{ placeName(row.braname) }}

      template(#cell-verificator='{ row }')
        span.verifications__cell {{ participantName(row.verificator) || row.verificator }}

      template(#cell-created_at='{ row }')
        span.verifications__date {{ formatDateToHumanDateTime(row.created_at) }}

      template(#cell-status='{ row }')
        .verifications__status
          BaseBadge(:variant='statusView(row.status).variant') {{ statusView(row.status).label }}
          .verifications__decision(v-if='row.decided_by') {{ decisionLine(row) }}

      template(#cell-actions='{ row }')
        .verifications__actions(@click.stop)
          BaseButton(
            v-if='row.status === PENDING',
            variant='primary',
            size='sm',
            :loading='deciding === row.id',
            @click='openReview(row)'
          ) {{ $t('verification.verificationsJournal.reviewAction') }}
          span.verifications__no-action(v-else) —

      template(v-if='!firstLoad && reviews.length', #footer)
        .verifications__foot
          span {{ $t('verification.verificationsJournal.totalSummary', { total: reviews.length }) }}

    //- Мобайл (≤ 599px): компактные карточки, нажатие открывает тот же DetailsDrawer.
    .verifications-cards.verifications-mobile
      template(v-if='firstLoad && !reviews.length')
        .verif-card.verif-card--skeleton(v-for='idx in 4', :key='`skel-${idx}`')
          .verif-card__row
            q-skeleton(type='text', width='48%')
            q-skeleton(type='rect', width='92px', height='22px')
          .verif-card__row
            q-skeleton(type='text', width='60%')
          .verif-card__row
            q-skeleton(type='text', width='36%')
      template(v-else)
        .verif-card(
          v-for='row in reviews',
          :key='row.id',
          @click='openReview(row)'
        )
          .verif-card__row
            span.verif-card__name {{ participantName(row.username) || row.username }}
            BaseBadge(:variant='statusView(row.status).variant') {{ statusView(row.status).label }}
          .verif-card__row.verif-card__row--meta
            span {{ placeName(row.braname) }}
            span {{ formatDateToHumanDateTime(row.created_at) }}
          .verif-card__row.verif-card__row--meta
            span {{ participantName(row.verificator) || row.verificator }}
          .verif-card__actions(v-if='row.status === PENDING', @click.stop)
            BaseButton(
              variant='primary',
              size='sm',
              :loading='deciding === row.id',
              @click='openReview(row)'
            ) {{ $t('verification.verificationsJournal.reviewAction') }}

        .verifications__foot
          span {{ $t('verification.verificationsJournal.totalSummary', { total: reviews.length }) }}

  EmptyState(
    v-else,
    :title='$t("verification.verificationsJournal.emptyTitle")',
    :body='$t("verification.verificationsJournal.emptyBody")'
  )
    template(#icon)
      q-icon(name='verified_user', size='48px')

  VerificationReviewDrawer(
    v-model='reviewOpen',
    :review='selected',
    :full-name='selected ? participantName(selected.username) : ""',
    :verificator-name='selected ? participantName(selected.verificator) || selected.verificator : ""',
    :decided-by-name='selected?.decided_by ? participantName(selected.decided_by) || selected.decided_by : ""',
    :place-name='selected ? placeName(selected.braname) : ""',
    :busy='Boolean(deciding)',
    :load-photos='loadPhotos',
    @approve='onApprove',
    @reject='onReject'
  )
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { BaseBadge, BaseBanner, BaseButton, BaseTable, EmptyState } from '@coopenomics/ui-kit';
import type { BaseTableColumn } from '@coopenomics/ui-kit';
import { formatDateToHumanDateTime } from 'src/shared/lib/utils/dates';
import type { VerificationNaming } from 'src/shared/lib/verification';
import { useFirstLoad } from 'src/shared/lib/composables';
import type { IVerificationReview } from '../api';
import { useVerificationReviews, verificationReviewStatusView } from '../model';
import VerificationReviewDrawer from './VerificationReviewDrawer.vue';
import { t } from 'src/shared/i18n';
import { useLiveReload } from 'src/shared/lib/realtime';

const PENDING = Zeus.VerificationReviewStatus.Pending;

const props = defineProps<{
  /** Человеческие имена пайщиков и участков — служебные id в журнале не нужны. */
  naming?: VerificationNaming;
}>();

const emit = defineEmits<{
  /** Решение совета меняет уровни пайщика — реестр надо перечитать. */
  (e: 'changed'): void;
  /** Счётчик сверок, ждущих решения — для бейджа на вкладке «Верификации». */
  (e: 'pending-count', count: number): void;
}>();

const { reviews, pending, loading, deciding, load, loadPhotos, approve, reject } =
  useVerificationReviews();

const firstLoad = useFirstLoad(loading);

const reviewOpen = ref(false);
const selectedId = ref<string | null>(null);

const selected = computed<IVerificationReview | null>(() => {
  if (!selectedId.value) return null;
  return reviews.value.find((r) => r.id === selectedId.value) ?? null;
});

watch(
  () => pending.value.length,
  (count) => emit('pending-count', count),
  { immediate: true },
);

const columns = computed<BaseTableColumn<IVerificationReview>[]>(() => [
  { key: 'username', label: t('verification.verificationsJournal.memberColumn') },
  { key: 'place', label: t('verification.verificationsJournal.placeColumn'), width: '180px' },
  { key: 'verificator', label: t('verification.verificationsJournal.verificatorColumn'), width: '180px' },
  {
    key: 'created_at',
    label: t('verification.verificationsJournal.whenColumn'),
    width: '152px',
    sortable: true,
    nowrap: true,
  },
  { key: 'status', label: t('verification.verificationsJournal.statusColumn'), width: '196px' },
  ...(pending.value.length
    ? [{ key: 'actions', label: '', width: '124px', align: 'right' as const, nowrap: true }]
    : []),
]);

const statusView = verificationReviewStatusView;

const participantName = (username: string): string => props.naming?.attestorName?.(username) || '';

const placeName = (braname: string): string =>
  braname
    ? t('verification.verificationsJournal.branchPlaceName', {
        branch: props.naming?.branchName?.(braname) || braname,
      })
    : t('verification.verificationsJournal.councilPlaceName');

const decisionLine = (review: IVerificationReview): string => {
  const who = participantName(review.decided_by ?? '') || review.decided_by;
  const when = review.decided_at ? formatDateToHumanDateTime(review.decided_at) : '';
  const reason = review.decision_reason ? ` — ${review.decision_reason}` : '';
  return `${who}${when ? `, ${when}` : ''}${reason}`;
};

const openReview = (review: IVerificationReview) => {
  selectedId.value = review.id;
  reviewOpen.value = true;
};

const onApprove = async (reviewId: string) => {
  if (await approve(reviewId)) {
    reviewOpen.value = false;
    emit('changed');
  }
};

const onReject = async (reviewId: string, reason: string) => {
  if (await reject(reviewId, reason)) {
    reviewOpen.value = false;
    emit('changed');
  }
};

onMounted(() => load());

useLiveReload([{ code: 'core', table: 'verification_reviews' }], () => load(true));

defineExpose({ reload: () => load(), pending });
</script>

<style scoped lang="scss">
.verifications {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.verifications-cards.verifications-mobile {
  display: none;
}

@media (max-width: 599px) {
  .verifications-desktop {
    display: none;
  }

  .verifications-cards.verifications-mobile {
    display: flex;
  }
}

.verifications-cards {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.verif-card {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  padding: var(--p-3) var(--p-4);
  cursor: pointer;

  &--skeleton {
    cursor: default;
  }
}

.verif-card__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);

  &--meta {
    font-size: var(--p-fs-meta);
    color: var(--p-ink-3);
  }
}

.verif-card__name {
  font-weight: 500;
  color: var(--p-ink);
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.verif-card__actions {
  display: flex;
  margin-top: var(--p-1);
}

.verifications__who {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.verifications__name {
  font-weight: 500;
  color: var(--p-ink);
  overflow-wrap: break-word;
}

.verifications__username {
  font-family: var(--p-mono);
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
}

.verifications__cell {
  color: var(--p-ink-2);
}

.verifications__date {
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.verifications__status {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
  align-items: flex-start;
}

.verifications__decision {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  color: var(--p-ink-3);
}

.verifications__actions {
  display: inline-flex;
  justify-content: flex-end;
}

.verifications__no-action {
  color: var(--p-ink-3);
}

.verifications__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}
</style>
