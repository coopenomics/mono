<template lang="pug">
.approvals-table-widget(:class="{ 'approvals-table-widget--selected': selectedPending.length }")
  template(v-if="loading || approvals.length")
    //- Постоянная полоса над таблицей: место под счётчик и кнопки пачки
    //- зарезервировано всегда, поэтому отметка строк не сдвигает таблицу.
    .approvals-table-widget__bar
      .approvals-table-widget__info
        span.approvals-table-widget__count(v-if="selectedPending.length")
          | {{ $t('chairman.approvalsTableWidget.selectedCount', { count: selectedPending.length }) }}
        BaseChip.approvals-table-widget__member-chip(v-if="memberFilter", variant="accent", size="sm")
          span {{ $t('chairman.approvalsTableWidget.activeMemberFilter', { name: memberFilter.label }) }}
          button.approvals-table-widget__chip-remove(
            type="button"
            :aria-label="$t('chairman.approvalsTableWidget.clearMemberFilter')"
            @click="emit('clear-member')"
          )
            q-icon(name="close", size="14px")
      .approvals-table-widget__actions(v-if="selectedPending.length")
        BaseButton(variant="primary", size="sm", :loading="bulkBusy", @click="askBulk('approve')") {{ $t('chairman.approvalsTableWidget.approveSelected') }}
        BaseButton(variant="secondary", size="sm", :loading="bulkBusy", @click="askBulk('decline')") {{ $t('chairman.approvalsTableWidget.declineSelected') }}

    BaseTable.approvals-table-widget__desktop(
      :columns="columns"
      :rows="approvals"
      row-key="approval_hash"
      :loading="loading"
      selection="multiple"
      v-model:selected="selected"
      clickable-rows
      :mobile-cards="false"
      min-width="820px"
      :server-sort="true"
      :sort-by="pagination ? pagination.sortBy : undefined"
      :descending="pagination ? pagination.descending : undefined"
      @sort="(payload) => emit('sort', payload)"
      @row-click="openDetails"
    )
      template(#cell-username="{ row }")
        IdentityCell(:account-name="row.username" :full-name="fioCache.get(row.username) || null")
      template(#cell-action="{ row }")
        .approval-action
          span.approval-action__title {{ actionLabel(row) }}
          span.approval-action__context(v-if="contextOf(row).summary") {{ contextOf(row).summary }}
      template(#cell-status="{ row }")
        BaseBadge(:variant="statusOf(row.status).variant") {{ statusOf(row.status).label }}
      template(#cell-created_at="{ row }") {{ formatDate(row.created_at) }}
      template(v-if="pagination && pagination.rowsNumber > pagination.rowsPerPage" #footer)
        TablePager(
          :label="$t('chairman.approvalsTableWidget.pagerLabel')"
          :page="pagination.page"
          :rows-per-page="pagination.rowsPerPage"
          :rows-number="pagination.rowsNumber"
          @update:page="(page) => emit('update:page', page)"
        )

    //- Телефон: компактные карточки записи вместо разложенной по строкам
    //- таблицы. Отметка стоит в шапке карточки, а не отдельной пустой строкой.
    .approvals-table-widget__cards
      template(v-if="loading && !approvals.length")
        .approval-card.approval-card--skeleton(v-for="n in 4" :key="`skel-${n}`")
          q-skeleton(type="text" width="42%")
          q-skeleton(type="text" width="84%")
          q-skeleton(type="text" width="56%")
      template(v-else)
        .approval-card(
          v-for="row in approvals"
          :key="row.approval_hash"
          :class="{ 'approval-card--selected': isSelected(row) }"
          @click="openDetails(row)"
        )
          .approval-card__head
            .approval-card__check(@click.stop)
              BaseCheckbox(
                :model-value="isSelected(row)"
                :aria-label="$t('chairman.approvalsTableWidget.selectRowAriaLabel')"
                @update:model-value="(val) => toggleSelect(row, Boolean(val))"
              )
            IdentityCell.approval-card__identity(:account-name="row.username" :full-name="fioCache.get(row.username) || null")
          .approval-card__action
            .approval-action
              span.approval-action__title {{ actionLabel(row) }}
              span.approval-action__context(v-if="contextOf(row).summary") {{ contextOf(row).summary }}
          .approval-card__foot
            BaseBadge(:variant="statusOf(row.status).variant") {{ statusOf(row.status).label }}
            span.approval-card__date {{ $t('chairman.approvalsTableWidget.createdLine', { date: formatDate(row.created_at) }) }}

  .approvals-table-widget__empty(v-else)
    EmptyState(
      :title="filtered ? $t('chairman.approvalsTableWidget.emptyFilteredTitle') : $t('chairman.approvalsTableWidget.emptyTitle')"
      :body="filtered ? $t('chairman.approvalsTableWidget.emptyFilteredBody') : $t('chairman.approvalsTableWidget.emptyBody')"
    )
      template(#icon)
        q-icon(name="inbox" size="22px")
      template(#action, v-if="filtered")
        BaseButton(variant="secondary", size="sm", @click="emit('reset-filters')") {{ $t('chairman.approvalsTableWidget.resetFilters') }}

  //- Подробности — справа, как у вопроса повестки: документы свёрнуты, решение
  //- принимается не закрывая панель.
  DetailsDrawer(v-model="detailsOpen" :title="detailsTitle" :width="720")
    template(v-if="current")
      DataRow(:label="$t('chairman.approvalsTableWidget.column.member')" :value="fioCache.get(current.username) || current.username")
      DataRow(:label="$t('chairman.approvalsTableWidget.column.username')" :value="current.username" mono copyable)
      DataRow(:label="$t('chairman.approvalsTableWidget.column.action')" :value="actionLabel(current)")
      template(v-for="fact in contextOf(current).facts" :key="fact.key")
        DataRow(:label="fact.label" :value="fact.value" :mono="Boolean(fact.mono)")
      DataRow(:label="$t('chairman.approvalsTableWidget.column.created')" :value="formatDate(current.created_at)")
      DataRow(:label="$t('chairman.approvalsTableWidget.column.state')")
        template(#value-override)
          BaseBadge(:variant="statusOf(current.status).variant") {{ statusOf(current.status).label }}
      ComplexDocument.q-mt-md(v-if="current.document" :document="current.document" collapsible)
    template(#footer)
      .row.justify-end.q-gutter-sm(v-if="current && current.status === Zeus.ApprovalStatus.PENDING")
        BaseButton(variant="secondary" :loading="singleBusy" @click="askSingle('decline')" v-if="declinable(current)") {{ $t('chairman.declineApprovalButton.declineLabel') }}
        BaseButton(variant="primary" :loading="singleBusy" @click="askSingle('approve')") {{ $t('chairman.confirmApprovalButton.approveLabel') }}

  BaseDialog(v-model="confirmOpen" :title="confirmTitle" size="sm")
    p {{ confirmText }}
    //- Причину отказа видит тот, кому отказали: она приходит к нему в стол.
    BaseInput.q-mt-sm(
      v-if="confirmKind === 'decline'"
      v-model="declineReason"
      :label="$t('chairman.approvalsTableWidget.declineReasonLabel')"
      type="textarea"
      :rows="2"
      required
    )
    template(#footer)
      BaseButton(variant="ghost" :disabled="bulkBusy || singleBusy" @click="confirmOpen = false") {{ $t('chairman.confirmApprovalButton.cancelLabel') }}
      BaseButton(
        :variant="confirmKind === 'approve' ? 'primary' : 'danger'"
        :disabled="confirmKind === 'decline' && !declineReason.trim()"
        :loading="bulkBusy || singleBusy"
        @click="runConfirmed"
      ) {{ confirmKind === 'approve' ? $t('chairman.confirmApprovalButton.approveLabel') : $t('chairman.declineApprovalButton.declineLabel') }}
</template>

<script lang="ts" setup>
import { Zeus } from '@coopenomics/sdk';
import { computed, ref, watch, type Ref } from 'vue';
import { uiLocale } from 'src/shared/i18n';
import type { IApproval } from 'app/extensions/chairman/entities/Approval/model/types';

/** Элемент реестра: в выдаче SDK тип допускает пустоту, в списке её нет. */
type Approval = NonNullable<IApproval>;
import { useConfirmApproval } from 'app/extensions/chairman/features/Approval/ConfirmApproval';
import { useDeclineApproval } from 'app/extensions/chairman/features/Approval/DeclineApproval';
import { get_approval_action_label, is_approval_declinable } from 'app/extensions/chairman/shared';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { getApprovalDrawerTitle } from 'src/shared/lib/approval';
import { useFioCache } from 'src/shared/lib/account/useFioCache';
import { BaseBadge, BaseButton, BaseCheckbox, BaseChip, BaseDialog, BaseInput, BaseTable, EmptyState, TablePager } from '@coopenomics/ui-kit';
import type { BaseTableColumn } from '@coopenomics/ui-kit';
import { ComplexDocument } from 'src/shared/ui/ComplexDocument';
import { DataRow, DetailsDrawer, IdentityCell } from 'src/shared/ui/domain';
import { t } from '../../../i18n';
import { useApprovalContext } from '../model';

/**
 * Запросы предварительных одобрений председателя. Пайщик показан человеческим
 * именем (учётное имя рядом, с копированием), подробности и документы уходят в
 * правую панель, а одинаковые решения принимаются пачкой по отметкам.
 */
interface Props {
  approvals: Approval[];
  loading?: boolean;
  /** Страницы и порядок считает сервер — экран отдаёт номер, сортировку и общее число. */
  pagination?: { page: number; rowsPerPage: number; rowsNumber: number; sortBy?: string; descending?: boolean };
  /** Найденный в шапке пайщик: показывается чипом над таблицей. */
  memberFilter?: { username: string; label: string } | null;
  /** Отбор сужает выдачу: пустое состояние объясняет это и даёт сбросить. */
  filtered?: boolean;
}

const props = withDefaults(defineProps<Props>(), { approvals: () => [], loading: false, memberFilter: null, filtered: false });
const emit = defineEmits<{
  'update:page': [page: number];
  sort: [sort: { sortBy: string; descending: boolean }];
  'clear-member': [];
  'reset-filters': [];
}>();

const STATUS_LABELS: Record<string, { label: string; variant: 'pos' | 'warn' | 'neg' | 'neutral' }> = {
  PENDING: { label: t('chairman.approval.status.pending'), variant: 'warn' },
  APPROVED: { label: t('chairman.approval.status.approved'), variant: 'pos' },
  DECLINED: { label: t('chairman.approval.status.declined'), variant: 'neg' },
};

const columns: BaseTableColumn<Approval>[] = [
  { key: 'username', label: t('chairman.approvalsTableWidget.column.member'), width: '260px', sortable: true },
  { key: 'action', label: t('chairman.approvalsTableWidget.column.action'), sortable: true },
  { key: 'status', label: t('chairman.approvalsTableWidget.column.state'), width: '140px', nowrap: true, sortable: true },
  { key: 'created_at', label: t('chairman.approvalsTableWidget.column.created'), width: '130px', nowrap: true, sortable: true },
];

const { fioCache, enrichFio } = useFioCache();
const { confirmApproval } = useConfirmApproval();
const { declineApproval } = useDeclineApproval();
const { contextOf, ensureApprovalContext } = useApprovalContext(() => props.approvals);

const selected = ref<Approval[]>([]);
const detailsOpen = ref(false);
const current = ref<Approval | null>(null);
const confirmOpen = ref(false);
const confirmKind = ref<'approve' | 'decline'>('approve');
const confirmScope = ref<'single' | 'bulk'>('single');
const declineReason = ref('');
const bulkBusy = ref(false);
const singleBusy = ref(false);

const selectedPending = computed(() => selected.value.filter((a) => a.status === Zeus.ApprovalStatus.PENDING));
const detailsTitle = computed(() => {
  const row = current.value;
  return getApprovalDrawerTitle(
    row,
    row ? actionLabel(row) : '',
    t('chairman.approvalsTableWidget.detailsDefaultTitle'),
  );
});
const confirmTitle = computed(() => (confirmKind.value === 'approve' ? t('chairman.confirmApprovalButton.title') : t('chairman.approvalsTableWidget.declineConfirmTitle')));
const confirmText = computed(() => {
  const n = confirmScope.value === 'bulk' ? selectedPending.value.length : 1;
  if (confirmKind.value === 'approve') {
    return n === 1 ? t('chairman.approvalsTableWidget.approveConfirmOne') : t('chairman.approvalsTableWidget.approveConfirm', n);
  }
  return n === 1 ? t('chairman.approvalsTableWidget.declineConfirmOne') : t('chairman.approvalsTableWidget.declineConfirm', n);
});

const statusOf = (s: string) => STATUS_LABELS[s] ?? { label: s, variant: 'neutral' as const };
const actionLabel = (a: Approval) => get_approval_action_label(a.callback_contract, a.callback_action_approve);
const declinable = (a: Approval) => is_approval_declinable(a.callback_contract, a.callback_action_approve);
// Дата приходит из SDK и строкой, и объектом, а тип у неё в схеме неизвестный.
const formatDate = (date: unknown) => {
  if (date instanceof Date) return date.toLocaleDateString(uiLocale());
  return typeof date === 'string' ? new Date(date).toLocaleDateString(uiLocale()) : '______';
};

function openDetails(row: Approval): void {
  current.value = row;
  detailsOpen.value = true;
  void ensureApprovalContext(row);
}

function isSelected(row: Approval): boolean {
  return selected.value.some((a) => a.approval_hash === row.approval_hash);
}

function toggleSelect(row: Approval, checked: boolean): void {
  const rest = selected.value.filter((a) => a.approval_hash !== row.approval_hash);
  selected.value = checked ? [...rest, row] : rest;
}

function askSingle(kind: 'approve' | 'decline'): void {
  declineReason.value = '';
  confirmKind.value = kind;
  confirmScope.value = 'single';
  confirmOpen.value = true;
}

function askBulk(kind: 'approve' | 'decline'): void {
  declineReason.value = '';
  confirmKind.value = kind;
  confirmScope.value = 'bulk';
  confirmOpen.value = true;
}

/** Одно решение по одному запросу: одобрение подписывает документ второй подписью. */
async function decide(a: Approval, kind: 'approve' | 'decline'): Promise<void> {
  if (kind === 'approve') {
    await confirmApproval(a.coopname, a.approval_hash, a.document);
  } else {
    await declineApproval({ coopname: a.coopname, approval_hash: a.approval_hash.toLowerCase(), reason: declineReason.value.trim() });
  }
}

/** Что решаем и по каким запросам — берётся из того, как открыли подтверждение. */
function pendingScope(): { items: Approval[]; busy: Ref<boolean> } {
  if (confirmScope.value === 'bulk') return { items: [...selectedPending.value], busy: bulkBusy };
  return { items: current.value ? [current.value] : [], busy: singleBusy };
}

/** Итог пачки одним сообщением: сколько решений прошло. */
function reportDone(kind: 'approve' | 'decline', done: number): void {
  if (done) SuccessAlert(kind === 'approve' ? t('chairman.approvalsTableWidget.approvedCount', { count: done }) : t('chairman.approvalsTableWidget.declinedCount', { count: done }));
}

async function runConfirmed(): Promise<void> {
  const kind = confirmKind.value;
  const { items, busy } = pendingScope();
  if (!items.length) return;
  busy.value = true;
  let done = 0;
  try {
    // Каждый запрос решается отдельной транзакцией: пачка — сокращение нажатий,
    // а не одна операция в цепи. Первый отказ останавливает цикл, уже принятые
    // решения остаются в силе.
    for (const a of items) {
      await decide(a, kind);
      done += 1;
    }
    reportDone(kind, done);
    selected.value = [];
    confirmOpen.value = false;
    if (confirmScope.value === 'single') detailsOpen.value = false;
  } catch (e) {
    reportDone(kind, done);
    FailAlert(e);
  } finally {
    busy.value = false;
  }
}

watch(
  () => props.approvals,
  (list) => {
    const next = list ?? [];
    // Строка могла сменить статус или уйти из выдачи — отметки держим только
    // на актуальных запросах этой страницы.
    selected.value = selected.value
      .map((a) => next.find((row) => row.approval_hash === a.approval_hash))
      .filter((a): a is Approval => Boolean(a));
    void enrichFio(next.map((a) => a.username));
  },
  { immediate: true },
);
</script>

<style scoped lang="scss">
.approvals-table-widget {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.approvals-table-widget__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
  min-height: var(--p-7);
  margin-bottom: var(--p-3);
}

.approvals-table-widget__info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
  min-width: 0;
}

.approvals-table-widget__count {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.approvals-table-widget__chip-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin-left: var(--p-1);
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.85;

  &:hover {
    opacity: 1;
  }
}

.approvals-table-widget__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
  flex-shrink: 0;
}

.approvals-table-widget__empty {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
}

.approvals-table-widget__cards {
  display: none;
}

.approval-card {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  padding: var(--p-3) var(--p-4);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  cursor: pointer;
  transition: background var(--p-dur-fast, 120ms) var(--p-ease-standard);

  &:active {
    background: var(--p-surface-2);
  }
}

.approval-card--selected {
  background: var(--p-primary-soft);
  border-color: var(--p-primary-line);
}

.approval-card--skeleton {
  cursor: default;
}

.approval-card__head {
  display: flex;
  align-items: flex-start;
  gap: var(--p-2);
  min-width: 0;
}

.approval-card__check {
  flex-shrink: 0;
  margin: calc(var(--p-1) * -1) 0 0 calc(var(--p-1) * -1);
}

.approval-card__identity {
  flex: 1 1 auto;
  min-width: 0;
}

.approval-card__action {
  font-size: var(--p-fs-body);
  line-height: var(--p-lh-body);
  color: var(--p-ink);
  overflow-wrap: anywhere;
}

.approval-action {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: calc(var(--p-1) / 2);
  min-width: 0;
}

.approval-action__title {
  color: var(--p-ink);
  overflow-wrap: anywhere;
}

.approval-action__context {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
  overflow-wrap: anywhere;
}

.approval-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.approval-card__date {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 600px) {
  .approvals-table-widget__desktop {
    display: none;
  }

  .approvals-table-widget__cards {
    display: flex;
    flex-direction: column;
    gap: var(--p-2);
  }

  .approvals-table-widget--selected {
    // Низ карточек не прячется под закреплённой полосой действий.
    padding-bottom: calc(var(--p-9) + var(--p-3) + env(safe-area-inset-bottom, 0px));
  }

  .approvals-table-widget__actions {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 20;
    width: auto;
    padding: var(--p-2) var(--p-3) calc(var(--p-2) + env(safe-area-inset-bottom, 0px));
    background: var(--p-surface);
    border-top: 1px solid var(--p-line);
    box-shadow: var(--p-shadow-pop);
  }

  .approvals-table-widget__actions :deep(.base-btn) {
    flex: 1 1 0;
  }
}
</style>
