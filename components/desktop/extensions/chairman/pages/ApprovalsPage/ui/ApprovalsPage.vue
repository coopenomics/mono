<template lang="pug">
q-page.approvals-page
  //- Действия страницы — в шапке приложения: отбор по состоянию и поиск по
  //- пайщику компактными кнопками, как на остальных реестрах.
  Teleport(to='#header-actions-host', defer)
    StatusFilterButton(
      :options='statusOptions'
      :selected='statuses'
      :on-change='onStatusesChange'
    )
    BaseButton(variant='primary' size='sm' @click='searchOpen = true')
      template(#icon-left)
        q-icon(name='search', size='18px')
      | {{ $t('common.action.search') }}

  ApprovalsTableWidget(
    :approvals="approvalStore.approvals?.items || []"
    :loading="loading"
    :pagination="pagination"
    :member-filter="memberFilter"
    :filtered="hasFilter"
    @update:page="onPageChange"
    @sort="onSort"
    @clear-member="clearMemberFilter"
    @reset-filters="resetFilters"
  )

  ApprovalSearchDialog(
    v-model="searchOpen"
    :username="memberFilter?.username ?? ''"
    :label="memberFilter?.label ?? ''"
    @select="onMemberSelect"
  )
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { FailAlert } from 'src/shared/api';
import { ApprovalsTableWidget } from 'app/extensions/chairman/widgets/ApprovalsTableWidget/ui';
import { ApprovalSearchDialog } from 'app/extensions/chairman/features/Approval/SearchApproval';
import { BaseButton } from '@coopenomics/ui-kit';
import { StatusFilterButton } from 'src/shared/ui/domain';
import { useApprovalStore } from 'app/extensions/chairman/entities/Approval/model';

import { Zeus } from '@coopenomics/sdk';
import { t } from '../../../i18n';
import { useLiveReload, type ChainTableRef } from 'src/shared/lib/realtime';

const approvalStore = useApprovalStore();
const route = useRoute();

const loading = ref(true);
const searchOpen = ref(false);

// Отбор по состоянию: по умолчанию показываем то, что ждёт решения.
const statuses = ref<Zeus.ApprovalStatus[]>([Zeus.ApprovalStatus.PENDING]);

const statusOptions = computed(() => [
  { key: 'pending', label: t('chairman.approval.status.pending'), statuses: [Zeus.ApprovalStatus.PENDING] },
  { key: 'approved', label: t('chairman.approval.status.approved'), statuses: [Zeus.ApprovalStatus.APPROVED] },
  { key: 'declined', label: t('chairman.approval.status.declined'), statuses: [Zeus.ApprovalStatus.DECLINED] },
]);

// Поиск по пайщику: имя аккаунта и ФИО из подсказки поиска.
const memberFilter = ref<{ username: string; label: string } | null>(null);

// Пагинация и сортировка. Ключ колонки на экране переводится в поле цепи,
// которое можно сортировать на сервере.
const pagination = ref({
  sortBy: 'created_at',
  descending: true,
  page: 1,
  rowsPerPage: 25,
  rowsNumber: 0,
});

const SORT_FIELDS: Record<string, string> = {
  username: 'username',
  action: 'callback_action_approve',
  status: 'status',
  created_at: 'created_at',
};

const hasFilter = computed(() => {
  if (memberFilter.value) return true;
  const list = statuses.value;
  if (list.length === 0 || list.length === Object.keys(Zeus.ApprovalStatus).length) return false;
  return !(list.length === 1 && list[0] === Zeus.ApprovalStatus.PENDING);
});

// Загрузка одобрений. Тихая — без оверлея загрузки: так перечитывает лента,
// чтобы таблица не мигала на каждом решении председателя.
let loadSeq = 0;
const loadApprovals = async (silent = false) => {
  const seq = ++loadSeq;
  try {
    if (!silent) loading.value = true;

    const coopname = route.params.coopname as string;

    const data = {
      filter: {
        coopname,
        statuses: statuses.value.length ? [...statuses.value] : undefined,
        username: memberFilter.value?.username || undefined,
      },
      options: {
        page: pagination.value.page,
        limit: pagination.value.rowsPerPage,
        sortBy: SORT_FIELDS[pagination.value.sortBy] ?? 'created_at',
        sortOrder: (pagination.value.descending ? 'DESC' : 'ASC') as 'DESC' | 'ASC',
      },
    };

    await approvalStore.loadApprovals(data);
    if (seq !== loadSeq) return;
    // Общее число — в пагинацию таблицы: её подвал и листание работают от него,
    // отдельный пагинатор под таблицей больше не нужен.
    pagination.value.rowsNumber = approvalStore.approvals?.totalCount || 0;
  } catch (error) {
    if (seq !== loadSeq) return;
    console.error('Ошибка загрузки одобрений:', error);
    // Фоновое перечитывание не пугает отказом: следующий сигнал повторит.
    if (!silent) FailAlert(t('chairman.approvalsPage.loadError'));
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
};

const reloadFromFirstPage = () => {
  pagination.value.page = 1;
  void loadApprovals();
};

// Обработчик изменения отбора по состоянию.
const onStatusesChange = (next: string[]) => {
  statuses.value = next as Zeus.ApprovalStatus[];
  reloadFromFirstPage();
};

// Поиск по пайщику выбран в подсказке.
const onMemberSelect = (payload: { username: string; label: string }) => {
  memberFilter.value = payload.username ? payload : null;
  reloadFromFirstPage();
};

const clearMemberFilter = () => {
  memberFilter.value = null;
  reloadFromFirstPage();
};

const resetFilters = () => {
  memberFilter.value = null;
  statuses.value = [];
  reloadFromFirstPage();
};

// Листание: страницы считает сервер, экран только просит нужную.
const onPageChange = (page: number) => {
  pagination.value.page = page;
  void loadApprovals();
};

// Сортировка по заголовку колонки: строки приходят уже упорядоченными с сервера.
const onSort = (sort: { sortBy: string; descending: boolean }) => {
  if (!SORT_FIELDS[sort.sortBy]) return;
  pagination.value.sortBy = sort.sortBy;
  pagination.value.descending = sort.descending;
  reloadFromFirstPage();
};

// Инициализация
onMounted(() => {
  void loadApprovals();
});

// Одобрения — таблица базы узла расширения председателя: новое одобрение,
// подпись и отказ приходят по ленте изменений, список перечитывается сам.
const APPROVALS_TABLE: ChainTableRef = { code: 'chairman', table: 'chairman_approvals' };
useLiveReload([APPROVALS_TABLE], () => loadApprovals(true));

// Следим за изменением параметров маршрута
watch(() => route.params.coopname, () => {
  void loadApprovals();
});
</script>

<style scoped lang="scss">
.approvals-page {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);
  min-height: calc(100dvh - var(--p-topbar-h));

  @media (max-width: 768px) {
    padding: var(--p-4);
    min-height: auto;
  }
}
</style>
