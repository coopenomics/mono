<template lang="pug">
.participants-widget
  template(v-if='firstLoad || accounts.length')
    //- Десктоп: канон-таблица BaseTable во всю ширину и высоту; клик по строке
    //- открывает правую панель DetailsDrawer.
    BaseTable.participants-desktop(
      :columns='columns',
      :rows='accounts',
      row-key='username',
      :loading='firstLoad',
      :skeleton-rows='8',
      :mobile-cards='false',
      clickable-rows,
      server-sort,
      :sort-by='sortBy',
      :descending='sortDescending',
      min-width='920px',
      @sort='(sort) => emit("sort", sort)',
      @row-click='openDetails'
    )
      template(#cell-name='{ row }')
        .cell-person-row
          Avatar(
            :name='getName(row) || row.username',
            :src='row.avatar_url ?? undefined',
            size='sm'
          )
          .cell-person
            .cell-person__name {{ getName(row) || row.username }}
            .cell-person__sub
              span.cell-person__username {{ row.username }}
              span.cell-person__email(v-if='getAccountEmail(row)') · {{ getAccountEmail(row) }}

      template(#cell-address='{ row }')
        .cell-address
          .cell-address__main(:class='{ "cell-address__main--empty": !getAccountAddress(row) }')
            | {{ getAccountAddress(row) || '—' }}
            q-tooltip(v-if='getAccountAddress(row)') {{ getAccountAddress(row) }}
          .cell-address__phone(v-if='getAccountPhone(row)') {{ getAccountPhone(row) }}

      template(#cell-joined_at='{ row }')
        .cell-dates
          .cell-dates__main {{ joinedDay(row) || '—' }}
          .cell-dates__sub(v-if='showAddedSub(row)')
            | {{ $t('participants.participantsTable.addedPrefix', { date: addedDay(row) }) }}
          q-tooltip {{ datesTooltip(row) }}

      template(#cell-status='{ row }')
        BaseBadge(:variant='getAccountStatusBadge(row).variant') {{ getAccountStatusBadge(row).label }}

      template(#cell-verification='{ row }')
        BaseBadge(:variant='verificationCell(row).variant') {{ verificationCell(row).short }}
          q-tooltip {{ verificationCell(row).tooltip }}

      template(v-if='!firstLoad && accounts.length', #footer)
        .table-foot
          span {{ rangeLabel }}
          BaseButton(
            v-if='hasMore',
            variant='ghost',
            size='sm',
            :loading='loading',
            @click='emit("load-more")'
          ) {{ $t('participants.participantsTable.loadMoreLabel') }}

    //- Мобайл (≤ 599px): компактные карточки, нажатие открывает тот же DetailsDrawer.
    .participants-cards.participants-mobile
      template(v-if='firstLoad && !accounts.length')
        .participant-card-skel(v-for='idx in 4', :key='`skel-${idx}`')
          .participant-card-skel__row
            q-skeleton(type='text', width='52%')
            q-skeleton(type='rect', width='96px', height='22px')
          .participant-card-skel__row
            q-skeleton(type='text', width='44%')
            q-skeleton(type='rect', width='78px', height='22px')
          .participant-card-skel__row
            q-skeleton(type='text', width='68%')
      template(v-else)
        ParticipantCard(
          v-for='account in accounts',
          :key='account.username',
          :participant='account',
          :naming='naming',
          @open='openDetails(account)'
        )
        .table-foot
          span {{ rangeLabel }}
          BaseButton(
            v-if='hasMore',
            variant='ghost',
            size='sm',
            :loading='loading',
            @click='emit("load-more")'
          ) {{ $t('participants.participantsTable.loadMoreLabel') }}

  EmptyState(
    v-else,
    :title='$t("participants.participantsTable.emptyTitle")',
    :body='$t("participants.participantsTable.emptyBody")'
  )
    template(#icon)
      q-icon(name='groups', size='48px')

  //- Правая панель пайщика: обзор, быстрые переходы, верификация, анкета.
  //- Открытый пайщик живёт в адресе (`?participant=<имя>`).
  DetailsDrawer(
    :model-value='overlay.isOpen.value',
    :title='selected ? (getName(selected) || selected.username) : $t("participants.participantsTable.defaultDrawerTitle")',
    :width='580',
    flush,
    resizable,
    storage-key='soviet:participants:drawer-width',
    @update:model-value='(v) => !v && overlay.close()'
  )
    template(#actions)
      BaseButton(
        variant='secondary',
        size='sm',
        :aria-label='$t("participants.participantsTable.openFullPageAriaLabel")',
        @click='openFullPage'
      )
        template(#icon-left)
          q-icon(name='open_in_full', size='16px')
        | {{ $t('participants.participantsTable.openFullPageButton') }}

    ParticipantDetails(
      v-if='selected',
      :key='selected.username',
      :participant='selected',
      :naming='naming',
      in-drawer,
      @update='(newData) => onUpdate(selected, newData)',
      @verification-changed='emit("verification-changed")'
    )
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ParticipantCard, ParticipantDetails } from '.';
import {
  formatAccountDateTime,
  formatAccountDay,
  getAccountAddedRaw,
  getAccountAddress,
  getAccountEmail,
  getAccountJoinedRaw,
  getAccountPhone,
  getName,
} from 'src/shared/lib/utils';
import { Avatar, BaseBadge, BaseButton, BaseTable, DetailsDrawer, EmptyState } from '@coopenomics/ui-kit';
import type { BaseTableColumn, BaseBadgeVariant } from '@coopenomics/ui-kit';
import { useQueryOverlay } from 'src/shared/lib/navigation';
import { useAccountStore } from 'src/entities/Account/model';
import { useLiveReload } from 'src/shared/lib/realtime';
import { PARTICIPANT_LIVE_TABLES } from '../model';
import { useFirstLoad } from 'src/shared/lib/composables';
import { getAccountStatusBadge } from 'src/entities/Account';
import {
  highestVerificationLevel,
  participantVerificationView,
  verificationBadgeVariant,
  type VerificationNaming,
} from 'src/shared/lib/verification';
import {
  type IAccount,
  type IIndividualData,
  type IOrganizationData,
  type IEntrepreneurData,
} from 'src/entities/Account/types';
import { t } from 'src/shared/i18n';

const props = defineProps<{
  accounts: IAccount[];
  loading: boolean;
  totalCount: number;
  hasMore: boolean;
  /** Как называть верификатора и участок в подписи уровня. */
  naming?: VerificationNaming;
  /** Колонка сортировки: `created_at` (дата добавления) или `joined_at`. */
  sortBy: string;
  /** Сначала новые (true) или сначала старые. */
  sortDescending: boolean;
}>();

const emit = defineEmits<{
  (e: 'verification-changed'): void;
  (e: 'load-more'): void;
  (e: 'sort', sort: { sortBy: string; descending: boolean }): void;
  (
    e: 'update',
    account: IAccount,
    newData: IIndividualData | IOrganizationData | IEntrepreneurData,
  ): void;
}>();

const overlay = useQueryOverlay('participant');
const route = useRoute();
const router = useRouter();
const accountStore = useAccountStore();

const selectedSnapshot = ref<IAccount | null>(null);
const selected = computed(
  () =>
    props.accounts.find((account) => account.username === overlay.value.value) ??
    (selectedSnapshot.value?.username === overlay.value.value ? selectedSnapshot.value : null),
);

const isOffPage = computed(
  () =>
    !!overlay.value.value &&
    !props.accounts.some((account) => account.username === overlay.value.value),
);

const loadSnapshot = async (): Promise<void> => {
  const username = overlay.value.value;
  if (!username || !isOffPage.value) return;
  try {
    const account = await accountStore.fetchAccount(username);
    if (account && overlay.value.value === username) selectedSnapshot.value = account;
  } catch {
    // Фоновое перечитывание молчит: следующий сигнал повторит.
  }
};

watch(() => overlay.value.value, () => void loadSnapshot(), { immediate: true });
useLiveReload(PARTICIPANT_LIVE_TABLES, loadSnapshot);

const firstLoad = useFirstLoad(() => props.loading);

// 5 компактных колонок (сумма фикс. ширин 700px < min-width 920px):
// Пайщик забирает остаток, на десктопе таблица полностью видна без скролла.
const columns: BaseTableColumn<IAccount>[] = [
  { key: 'name', label: t('participants.participantsTable.column.participant') },
  { key: 'address', label: t('participants.participantsTable.column.address'), width: '240px' },
  {
    key: 'joined_at',
    label: t('participants.participantsTable.column.joinedAt'),
    width: '148px',
    nowrap: true,
    sortable: true,
  },
  {
    key: 'status',
    label: t('participants.participantsTable.column.status'),
    width: '164px',
    nowrap: true,
  },
  {
    key: 'verification',
    label: t('participants.participantsTable.column.verification'),
    width: '148px',
    nowrap: true,
  },
];

const NOT_VERIFIED_CELL = {
  variant: 'neutral' as BaseBadgeVariant,
  short: t('participants.participantsTable.notVerified'),
  tooltip: t('participants.participantsTable.notVerifiedTooltip'),
};

const verificationCell = (row: IAccount) => {
  const level = highestVerificationLevel(participantVerificationView(row, props.naming));
  if (!level) return NOT_VERIFIED_CELL;
  return {
    variant: verificationBadgeVariant(level.type),
    short: level.short,
    tooltip: level.hint ? `${level.label} — ${level.hint}` : level.label,
  };
};

const joinedDay = (row: IAccount): string => formatAccountDay(getAccountJoinedRaw(row));
const addedDay = (row: IAccount): string => formatAccountDay(getAccountAddedRaw(row));

const showAddedSub = (row: IAccount): boolean => {
  const added = addedDay(row);
  if (!added) return false;
  const joined = joinedDay(row);
  return !joined || joined !== added;
};

const datesTooltip = (row: IAccount): string => {
  const joined = formatAccountDateTime(getAccountJoinedRaw(row));
  const added = formatAccountDateTime(getAccountAddedRaw(row));
  const parts: string[] = [];
  if (joined) parts.push(`${t('participants.participantsTable.column.joinedAt')}: ${joined}`);
  if (added) parts.push(`${t('participants.participantsTable.column.createdAt')}: ${added}`);
  return parts.join(' · ') || t('participants.participantsTable.missingValue');
};

const rangeLabel = computed(() => {
  const total = props.totalCount || props.accounts.length;
  const shown = props.accounts.length;
  return shown
    ? t('participants.participantsTable.rangeLabel', { shown, total })
    : t('participants.participantsTable.rangeEmptyLabel', { total });
});

const openDetails = (account: IAccount) => {
  selectedSnapshot.value = account;
  overlay.open(account.username);
};

const openFullPage = () => {
  const username = overlay.value.value;
  if (!username) return;
  void router.push({
    name: 'participant-details',
    params: { coopname: route.params.coopname, username },
  });
};

const onUpdate = (
  account: IAccount | null,
  newData: IIndividualData | IOrganizationData | IEntrepreneurData,
) => {
  if (account) emit('update', account, newData);
};
</script>

<style lang="scss" scoped>
.participants-widget {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

/* ─── Десктоп таблица vs мобайл карточки ────────────────────────────────── */
.participants-cards.participants-mobile {
  display: none;
}

@media (max-width: 599px) {
  .participants-desktop {
    display: none;
  }

  .participants-cards.participants-mobile {
    display: flex;
  }
}

.participants-cards {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.participant-card-skel {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  padding: var(--p-3) var(--p-4);
}

.participant-card-skel__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
}

/* ─── Ячейки таблицы ────────────────────────────────────────────────────── */
.cell-person-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.cell-person {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cell-person__name {
  font-weight: 600;
  color: var(--p-ink);
  overflow-wrap: break-word;
}

.cell-person__sub {
  display: flex;
  align-items: baseline;
  gap: var(--p-1);
  min-width: 0;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.cell-person__username {
  font-family: var(--p-mono);
  font-size: var(--p-fs-meta);
  flex-shrink: 0;
}

.cell-person__email {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-address {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cell-address__main {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;

  &--empty {
    color: var(--p-ink-3);
  }
}

.cell-address__phone {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.cell-dates {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cell-dates__main {
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.cell-dates__sub {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}

.table-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}
</style>
