<template lang="pug">
q-page.participants-page
  PageTabs.participants-page__tabs(
    :tabs='tabs',
    :active-key='activeTab',
    @select='(tab) => (activeTab = tab.key)'
  )

  .participants-page__card(v-if='activeTab === "participants"')
    FilterBar.q-mb-md(
      hide-search,
      :filters='verificationFilterDefs',
      v-model='filterValues'
    )
    ParticipantsTable(
      :accounts='accountStore.accounts.items',
      :loading='onLoading',
      :pagination='pagination',
      :sort-by='sortBy',
      :sort-descending='sortDescending',
      @update:page='goToPage',
      @sort='changeSort',
      :naming='verificationNaming',
      @update='update',
      @verification-changed='onVerificationChanged'
    )

  VerificationsJournal(
    v-else,
    ref='journalRef',
    :naming='verificationNaming',
    @changed='loadParticipants'
  )
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { FilterBar, type FilterDefinition, type FilterValues } from 'src/shared/ui/domain/FilterBar';
import { FailAlert } from 'src/shared/api';
import { useAccountStore } from 'src/entities/Account/model';
import { useSessionStore } from 'src/entities/Session';
import { AddUserButton } from 'src/features/User/AddUser/ui';
import { useDesktopStore } from 'src/entities/Desktop';
import { ImportParticipantsButton } from 'src/features/User/ImportParticipants';
import { ParticipantsTable, PARTICIPANT_LIVE_TABLES, useVerificationNaming } from 'src/widgets/Participants';
import { VerificationsJournal } from 'src/widgets/Verifications';
import { PageTabs } from '@coopenomics/ui-kit';
import type { PageTab } from '@coopenomics/ui-kit';
import { useHeaderActions } from 'src/shared/hooks';
import {
  AccountTypes,
  type IAccount,
  type IIndividualData,
  type IOrganizationData,
  type IEntrepreneurData,
  type IGetAccounts,
} from 'src/entities/Account/types';
import { t } from 'src/shared/i18n';
import { useLiveReload } from 'src/shared/lib/realtime';

const accountStore = useAccountStore();
const session = useSessionStore();
const onLoading = ref(false);

// Подписи уровней верификации: имена берём из загруженной страницы реестра,
// недостающих сверявших composable дочитывает сам.
const verificationNaming = useVerificationNaming(() => accountStore.accounts.items);

// Фильтр по уровню верификации: совету важно видеть, кого ещё предстоит
// верифицировать на кооперативных участках (без базового уровня — нужен паспорт).
const verificationFilterDefs: FilterDefinition[] = [
  {
    key: 'verification',
    label: t('cooperative.listOfParticipantsPage.verificationFilterLabel'),
    type: 'select',
    options: [
      { label: t('cooperative.listOfParticipantsPage.filterAll'), value: '' },
      { label: t('cooperative.listOfParticipantsPage.filterNoPassport'), value: 'no_passport' },
      { label: t('cooperative.listOfParticipantsPage.filterPassportVerified'), value: 'passport' },
      { label: t('cooperative.listOfParticipantsPage.filterNotVerified'), value: 'none' },
    ],
  },
];
const filterValues = ref<FilterValues>({});

// Отбор по верификации и постраничность делает сервер: уровни верификации
// живут в цепи, и отбирать их на одной загруженной странице было бы неверно.
const VERIFICATION_FILTER = {
  no_passport: 'NO_PASSPORT',
  passport: 'PASSPORT',
  none: 'NONE',
} as const;
type AccountsInput = NonNullable<IGetAccounts['data']>;

const PAGE_SIZE = 20;
const page = ref(1);
// Сортировка на сервере. По умолчанию — по дате добавления записи: она есть у
// каждого, в отличие от даты вступления, которую ставит решение совета. Реестр
// сортируется только по датам: остальные поля в базе узла не лежат.
const SORT_FIELDS: Record<string, string> = { created_at: 'created_at', joined_at: 'joined_at' };
const sortBy = ref('created_at');
const sortDescending = ref(true);
const pagination = computed(() => ({
  page: page.value,
  rowsPerPage: PAGE_SIZE,
  rowsNumber: accountStore.accounts.totalCount,
}));

// Вторая вкладка — журнал верификаций: что, когда и кем сверено. Совету он
// нужен как рабочая очередь: сверки с участков ждут его решения.
const activeTab = ref('participants');
const journalRef = ref<InstanceType<typeof VerificationsJournal> | null>(null);
// Журнал верификаций читает и решает только председатель совета — остальным
// сервер откажет, и вкладка была бы кнопкой в никуда.
const tabs = computed((): PageTab[] => [
  { key: 'participants', label: t('cooperative.listOfParticipantsPage.participantsTab'), count: accountStore.accounts.totalCount },
  ...(session.isChairman ? [{ key: 'verifications', label: t('cooperative.listOfParticipantsPage.verificationsTab') }] : []),
]);

// Сверка из реестра сразу попадает в журнал — перечитываем оба списка, чтобы
// вкладки не расходились.
const onVerificationChanged = async () => {
  await loadParticipants();
  await journalRef.value?.reload();
};

// Инжектим кнопку добавления пользователя в заголовок
const { registerAction } = useHeaderActions();
const desktop = useDesktopStore();

onMounted(() => {
  // Добавление и импорт пайщиков — действия совета; тем, кто реестр только читает, кнопки не показываются.
  if (!desktop.hasGrant('soviet', 'Participant:create')) return;
  registerAction({
    id: 'add-user',
    component: AddUserButton,
    order: 1,
  });
  registerAction({
    id: 'import-participants',
    component: ImportParticipantsButton,
    order: 2,
  });
});

const loadParticipants = async (silent = false) => {
  try {
    if (!silent) onLoading.value = true;
    const selected = filterValues.value.verification as keyof typeof VERIFICATION_FILTER | undefined;
    const verification = selected ? VERIFICATION_FILTER[selected] : undefined;
    await accountStore.getAccounts({
      data: (verification ? { verification } : {}) as AccountsInput,
      options: {
        page: page.value,
        limit: PAGE_SIZE,
        sortBy: `${SORT_FIELDS[sortBy.value] ?? 'created_at'}:${sortDescending.value ? 'desc' : 'asc'}`,
        sortOrder: sortDescending.value ? 'DESC' : 'ASC',
      },
    });
  } catch (e: any) {
    // Фоновое перечитывание не пугает отказом: следующий сигнал повторит.
    if (!silent) FailAlert(e);
  } finally {
    onLoading.value = false;
  }
};

// Живой реестр: вступление, регистрационный взнос, блокировка, выход и сверка
// личности меняют эти таблицы — страница перечитывается сама, без скелетона.
useLiveReload(PARTICIPANT_LIVE_TABLES, () => loadParticipants(true));

const changeSort = (sort: { sortBy: string; descending: boolean }) => {
  sortBy.value = SORT_FIELDS[sort.sortBy] ? sort.sortBy : 'created_at';
  sortDescending.value = sort.descending;
  page.value = 1;
  void loadParticipants();
};

const goToPage = (next: number) => {
  page.value = next;
  void loadParticipants();
};

// Сменили отбор — показываем его с первой страницы.
watch(
  () => filterValues.value.verification,
  () => {
    page.value = 1;
    void loadParticipants();
  },
);

loadParticipants();

const update = (
  account: IAccount,
  newData: IIndividualData | IOrganizationData | IEntrepreneurData,
) => {
  switch (account.private_account?.type) {
    case AccountTypes.individual:
      account.private_account.individual_data = {
        ...(newData as IIndividualData),
        passport: (newData as IIndividualData).passport ?? undefined,
      };
      break;
    case AccountTypes.entrepreneur:
      account.private_account.entrepreneur_data = newData as IEntrepreneurData;
      break;
    case AccountTypes.organization:
      account.private_account.organization_data = newData as IOrganizationData;
      break;
  }
  // Смена паспорта снимает сверку на сервере — перечитываем реестр и журнал,
  // чтобы бейдж верификации не показывал прежний уровень.
  void onVerificationChanged();
};
</script>

<style lang="scss" scoped>
.participants-page {
  /* Сверху отступа нет: полоса вкладок примыкает к шапке, как ей и положено —
     её собственная высота и нижняя линия и создают разделение. */
  padding: 0 var(--p-6, 24px) var(--p-6, 24px);
}

/* Таблица реестра в обрамлённой канон-поверхности */
.participants-page__card {
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-lg, 16px);
  overflow: hidden;
}

/* Мобайл (<768px ⇒ q-table grid-режим): пайщики рендерятся карточками, у
   каждой своя рамка. Внешняя обрамлённая поверхность страницы тут лишняя —
   даёт «подложку»/двойное обрамление, поэтому убираем её, карточки лежат
   прямо на холсте. На десктопе рамка остаётся (там таблица). */
@media (max-width: 767px) {
  .participants-page {
    padding: 0 var(--p-4, 16px) var(--p-4, 16px);
  }

  .participants-page__card {
    background: transparent;
    border: none;
    border-radius: 0;
    overflow: visible;
  }
}
</style>
