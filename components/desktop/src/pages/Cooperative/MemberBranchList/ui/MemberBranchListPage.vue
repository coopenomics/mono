<template lang="pug">
.branches-page
  PageHint(storage-key='chairman:branches:banner-dismissed')
    | {{ $t('cooperative.memberBranchListPage.bannerLine1') }}
    | {{ $t('cooperative.memberBranchListPage.bannerLine2') }}

  BaseTable(
    v-if='firstLoad || branches.length'
    :columns='columns'
    :rows='branches'
    row-key='braname'
    :loading='firstLoad'
    clickable-rows
    min-width='640px'
    @row-click='openDetails'
  )
    template(#cell-short_name='{ row }')
      .branch-cell__name {{ row.short_name }}
      .branch-cell__code.t-mono-sm.t-muted {{ row.braname }}
    template(#cell-trustee='{ row }')
      IdentityCell(
        :account-name='row.trustee?.username || ""'
        :full-name='getNameFromUserData(row.trustee) || null'
      )
    template(#cell-phone='{ row }')
      span.t-mono-sm {{ row.phone || '—' }}
    template(#cell-access='{ row }')
      BaseBadge(:variant='row.is_private ? "warn" : "pos"')
        | {{ row.is_private ? $t('cooperative.memberBranchListPage.privacyPrivate') : $t('cooperative.memberBranchListPage.privacyPublic') }}

  EmptyState(
    v-else
    :title='$t("cooperative.memberBranchListPage.emptyTitle")'
    :body='$t("cooperative.memberBranchListPage.emptyBody")'
  )
    template(#icon)
      q-icon(name='account_tree' size='44px')

  DetailsDrawer(
    :model-value='Boolean(selectedBranch)'
    :title='selectedBranch?.short_name || $t("cooperative.memberBranchListPage.drawerTitle")'
    :width='560'
    resizable
    storage-key='chairman:branches:drawer-width'
    @update:model-value='onDrawerVisibleChange'
  )
    .branch-drawer(v-if='selectedBranch')
      .branch-drawer__head
        BaseBadge(:variant='selectedBranch.is_private ? "warn" : "pos"')
          | {{ selectedBranch.is_private ? $t('cooperative.memberBranchListPage.privacyPrivate') : $t('cooperative.memberBranchListPage.privacyPublic') }}
        span.t-mono-sm.t-muted {{ selectedBranch.braname }}

      .branch-drawer__section
        .branch-drawer__section-title {{ $t('cooperative.memberBranchListPage.branchCardCaption') }}
        BranchCard(:key='`branch-${selectedBranch.braname}`' :branch='selectedBranch')

      .branch-drawer__section
        .branch-drawer__section-title {{ $t('cooperative.memberBranchListPage.accountCardCaption') }}
        BankDetailsCard(:key='`bank-${selectedBranch.braname}`' :bank-details='selectedBranch.bank_account')

      .branch-drawer__section
        .branch-drawer__section-title {{ $t('cooperative.memberBranchListPage.trusteeCardCaption') }}
        EditableIndividualCard(
          :key='`trustee-${selectedBranch.braname}`'
          :participant-data='selectedBranch.trustee'
          :readonly='true'
        )
        p.branch-drawer__hint {{ $t('cooperative.memberBranchListPage.trusteeHint') }}

      .branch-drawer__section
        .branch-drawer__section-title {{ $t('cooperative.memberBranchListPage.accessCaption') }}
        BranchPrivacyManager(:branch='selectedBranch')

    template(#footer v-if='selectedBranch')
      .branch-drawer__footer
        DeleteBranchButton(:branch='selectedBranch' @deleted='selectedBraname = null')
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { BaseBadge, BaseTable, DetailsDrawer, EmptyState, PageHint, type BaseTableColumn } from '@coopenomics/ui-kit';
import { IdentityCell } from 'src/shared/ui/domain';
import { useBranchStore, type IBranch } from 'src/entities/Branch/model';
import { CreateBranchButton } from 'src/features/Branch/CreateBranch';
import { DeleteBranchButton } from 'src/features/Branch/DeleteBranch';
import { BranchPrivacyManager } from 'src/features/Branch/BranchPrivacy';
import { getNameFromUserData } from 'src/shared/lib/utils/getNameFromUserData';
import { BranchCard } from 'src/widgets/BranchCard';
import { EditableIndividualCard } from 'src/shared/ui/EditableIndividualCard';
import { BankDetailsCard } from 'src/widgets/BankDetailsCard';
import { useSystemStore } from 'src/entities/System/model';
import { useHeaderActions } from 'src/shared/hooks';
import { useFirstLoad } from 'src/shared/lib/composables';
import { t } from 'src/shared/i18n';
import { BranchContract, SovietContract } from 'cooptypes';
import { useLiveReload, liveTable } from 'src/shared/lib/realtime';

const { info } = useSystemStore();
const branchStore = useBranchStore();
const { registerAction } = useHeaderActions();

const loading = ref(true);
const firstLoad = useFirstLoad(loading);
const selectedBraname = ref<string | null>(null);

const branches = computed<IBranch[]>(() => branchStore.branches || []);
const selectedBranch = computed<IBranch | null>(
  () => branches.value.find((item) => item.braname === selectedBraname.value) ?? null,
);

const columns: BaseTableColumn<IBranch>[] = [
  { key: 'short_name', label: t('cooperative.memberBranchListPage.column.name'), sortable: true },
  { key: 'trustee', label: t('cooperative.memberBranchListPage.column.trustee') },
  { key: 'phone', label: t('cooperative.memberBranchListPage.column.phone'), width: '180px', nowrap: true },
  { key: 'access', label: t('cooperative.memberBranchListPage.column.access'), width: '130px', nowrap: true },
];

function openDetails(row: IBranch): void {
  selectedBraname.value = row.braname;
}

function onDrawerVisibleChange(visible: boolean): void {
  if (!visible) selectedBraname.value = null;
}

async function loadBranches(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  try {
    await branchStore.loadBranches({ coopname: info.coopname });
  } catch (e) {
    console.warn('[branches] перечитывание не удалось', e);
  } finally {
    loading.value = false;
  }
}

// Участки и прикрепление пайщиков к ним (participant.braname) приходят по
// ленте изменений — список перечитывается сам.
useLiveReload(
  [
    liveTable(BranchContract, BranchContract.Tables.Branches),
    liveTable(SovietContract, SovietContract.Tables.Participants),
  ],
  () => loadBranches(true),
);

onMounted(() => {
  registerAction({
    id: 'create-branch',
    component: CreateBranchButton,
    order: 1,
  });
  void loadBranches();
});
</script>

<style scoped lang="scss">
.branches-page {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}

.branch-cell__name {
  font-weight: 600;
  color: var(--p-ink);
}

.branch-cell__code {
  margin-top: 2px;
}

.branch-drawer {
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}

.branch-drawer__head {
  display: flex;
  align-items: center;
  gap: var(--p-3);
}

.branch-drawer__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
}

.branch-drawer__section-title {
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink);
}

.branch-drawer__hint {
  margin: 0;
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body);
  color: var(--p-ink-2);
}

.branch-drawer__footer {
  display: flex;
  justify-content: flex-start;
  width: 100%;
}
</style>
