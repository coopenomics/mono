<template lang="pug">
//- Вкладки раздела поднимаются в слот под шапкой (hoist); компактный поповер
//- фильтра по верификации живёт справа на той же полосе — без пустого поля над таблицей.
PageTabs(
  :tabs='tabs',
  :active-key='activeTab',
  hoist,
  @select='(tab) => (activeTab = tab.key)'
)
  template(#actions, v-if='activeTab === "participants"')
    BaseButton(
      variant='secondary',
      size='sm',
      :aria-label='$t("cooperative.listOfParticipantsPage.verificationFilterLabel")'
    )
      template(#icon-left)
        q-icon(name='filter_list', size='16px')
      | {{ activeFilterLabel }}
      BaseBadge.q-ml-xs(v-if='selectedVerification', variant='info') 1
      template(#icon-right)
        q-icon(name='arrow_drop_down', size='18px')
      template(#menu)
        q-menu(anchor='bottom right', self='top right')
          q-list.verification-filter-menu(dense)
            q-item(
              v-for='opt in verificationOptions',
              :key='opt.value || "all"',
              clickable,
              v-close-popup,
              :active='selectedVerification === opt.value',
              @click='selectVerificationFilter(opt.value)'
            )
              q-item-section(avatar)
                q-icon(
                  :name='selectedVerification === opt.value ? "check" : ""',
                  color='primary',
                  size='16px'
                )
              q-item-section {{ opt.label }}

q-page.participants-page
  ParticipantsTable(
    v-if='activeTab === "participants"',
    :accounts='accountStore.accounts.items',
    :loading='onLoading',
    :total-count='accountStore.accounts.totalCount',
    :has-more='hasMore',
    :sort-by='sortBy',
    :sort-descending='sortDescending',
    :naming='verificationNaming',
    @load-more='loadMore',
    @sort='changeSort',
    @update='update',
    @verification-changed='onVerificationChanged'
  )

  VerificationsJournal(
    v-else,
    ref='journalRef',
    :naming='verificationNaming',
    @changed='onJournalChanged',
    @pending-count='(n) => (pendingVerificationsCount = n)'
  )
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { BaseBadge, BaseButton, PageTabs } from '@coopenomics/ui-kit';
import type { PageTab } from '@coopenomics/ui-kit';
import { FailAlert } from 'src/shared/api';
import { useAccountStore } from 'src/entities/Account/model';
import { useSessionStore } from 'src/entities/Session';
import { AddUserButton } from 'src/features/User/AddUser/ui';
import { useDesktopStore } from 'src/entities/Desktop';
import { ImportParticipantsButton } from 'src/features/User/ImportParticipants';
import { ParticipantsTable, PARTICIPANT_LIVE_TABLES, useVerificationNaming } from 'src/widgets/Participants';
import { VerificationsJournal, fetchPendingVerificationsCount } from 'src/widgets/Verifications';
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
const onLoading = ref(true);

const verificationNaming = useVerificationNaming(() => accountStore.accounts.items);

const VERIFICATION_FILTER = {
  no_passport: 'NO_PASSPORT',
  passport: 'PASSPORT',
  none: 'NONE',
} as const;
type VerificationFilterKey = '' | keyof typeof VERIFICATION_FILTER;
type AccountsInput = NonNullable<IGetAccounts['data']>;

const verificationOptions = computed<Array<{ label: string; value: VerificationFilterKey }>>(() => [
  { label: t('cooperative.listOfParticipantsPage.filterAll'), value: '' },
  { label: t('cooperative.listOfParticipantsPage.filterNoPassport'), value: 'no_passport' },
  { label: t('cooperative.listOfParticipantsPage.filterPassportVerified'), value: 'passport' },
  { label: t('cooperative.listOfParticipantsPage.filterNotVerified'), value: 'none' },
]);

const selectedVerification = ref<VerificationFilterKey>('');

const activeFilterLabel = computed(() => {
  if (!selectedVerification.value) {
    return t('cooperative.listOfParticipantsPage.verificationFilterLabel');
  }
  const found = verificationOptions.value.find((o) => o.value === selectedVerification.value);
  return found?.label ?? t('cooperative.listOfParticipantsPage.verificationFilterLabel');
});

const PAGE_SIZE = 25;
const SORT_FIELDS: Record<string, string> = { created_at: 'created_at', joined_at: 'joined_at' };
const sortBy = ref('joined_at');
const sortDescending = ref(true);

const activeTab = ref('participants');
const journalRef = ref<InstanceType<typeof VerificationsJournal> | null>(null);
const pendingVerificationsCount = ref(0);

const tabs = computed((): PageTab[] => [
  {
    key: 'participants',
    label: t('cooperative.listOfParticipantsPage.participantsTab'),
    count: accountStore.accounts.totalCount,
  },
  ...(session.isChairman
    ? [
        {
          key: 'verifications',
          label: t('cooperative.listOfParticipantsPage.verificationsTab'),
          count: pendingVerificationsCount.value || undefined,
        },
      ]
    : []),
]);

const hasMore = computed(
  () => (accountStore.accounts.currentPage ?? 1) < (accountStore.accounts.totalPages ?? 1),
);

const currentFilter = (): AccountsInput => {
  const key = selectedVerification.value;
  return (key ? { verification: VERIFICATION_FILTER[key] } : {}) as AccountsInput;
};

const currentSort = () => ({
  sortBy: `${SORT_FIELDS[sortBy.value] ?? 'joined_at'}:${sortDescending.value ? 'desc' : 'asc'}`,
  sortOrder: (sortDescending.value ? 'DESC' : 'ASC') as 'DESC' | 'ASC',
});

const loadParticipants = async (page = 1, append = false, silent = false) => {
  try {
    if (!silent) onLoading.value = true;
    const variables = {
      data: currentFilter(),
      options: {
        page,
        limit: PAGE_SIZE,
        ...currentSort(),
      },
    };
    if (append) {
      await accountStore.loadMoreAccounts(variables);
    } else {
      await accountStore.getAccounts(variables);
    }
  } catch (e: unknown) {
    if (!silent) FailAlert(e);
  } finally {
    onLoading.value = false;
  }
};

const reloadLoaded = async () => {
  try {
    await accountStore.reloadLoadedAccounts(currentFilter(), currentSort(), PAGE_SIZE);
  } catch (e) {
    console.warn('[participants] фоновое перечитывание не удалось', e);
  }
};

const loadPendingVerificationsCount = async (): Promise<void> => {
  if (!session.isChairman) return;
  try {
    pendingVerificationsCount.value = await fetchPendingVerificationsCount();
  } catch (e) {
    console.warn('[participants] фоновое чтение счётчика верификаций не удалось', e);
  }
};

// Живой реестр: вступление, регистрационный взнос, блокировка, выход и сверка
// личности меняют эти таблицы — все открытые порции перечитываются без мерцания.
useLiveReload(PARTICIPANT_LIVE_TABLES, reloadLoaded);
useLiveReload([{ code: 'core', table: 'verification_reviews' }], loadPendingVerificationsCount);

const loadMore = () => {
  if (onLoading.value || !hasMore.value) return;
  void loadParticipants((accountStore.accounts.currentPage ?? 1) + 1, true);
};

const changeSort = (sort: { sortBy: string; descending: boolean }) => {
  sortBy.value = SORT_FIELDS[sort.sortBy] ? sort.sortBy : 'joined_at';
  sortDescending.value = sort.descending;
  accountStore.clearAccounts();
  void loadParticipants(1, false);
};

const selectVerificationFilter = (value: VerificationFilterKey) => {
  if (selectedVerification.value === value) return;
  selectedVerification.value = value;
  accountStore.clearAccounts();
  void loadParticipants(1, false);
};

const onVerificationChanged = async () => {
  await reloadLoaded();
  if (journalRef.value) {
    await journalRef.value.reload();
  } else {
    await loadPendingVerificationsCount();
  }
};

const onJournalChanged = async () => {
  await reloadLoaded();
};

const { registerAction } = useHeaderActions();
const desktop = useDesktopStore();

onMounted(() => {
  if (desktop.hasGrant('soviet', 'Participant:create')) {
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
  }
  accountStore.clearAccounts();
  void loadParticipants(1, false);
  void loadPendingVerificationsCount();
});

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
  void onVerificationChanged();
};
</script>

<style lang="scss" scoped>
.participants-page {
  padding: var(--p-6);
}

.verification-filter-menu {
  min-width: 240px;
}

@media (max-width: 768px) {
  .participants-page {
    padding: var(--p-4);
  }
}
</style>
