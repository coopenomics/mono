<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { marketLiveTables } from 'src/shared/lib/marketplace';
import { Zeus } from '@coopenomics/sdk';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useSessionStore } from 'src/entities/Session/model';
import { BaseBadge, BaseButton, BaseInput, BaseDialog, BaseTable, EmptyState } from '@coopenomics/ui-kit';
import type { BaseTableColumn } from '@coopenomics/ui-kit';
import { IdentityCell, PageHint } from 'src/shared/ui/domain';
import { UserSearchSelector } from 'src/shared/ui/UserSearchSelector';
import { useBranchStore } from 'src/entities/Branch/model';
import { useConfirm } from 'src/shared/lib/composables';
import { useSystemStore } from 'src/entities/System/model';
import { useHeaderActions } from 'src/shared/hooks';
import AddSupplierButton from './AddSupplierButton.vue';
import { useQueryOverlay } from 'src/shared/lib/navigation';
import SupplierDetailOverlay from './SupplierDetailOverlay.vue';
import { getName } from 'src/shared/lib/utils/account';
import { api as accountApi } from 'src/entities/Account/api';
import {
  addSupplier,
  approveSupplier,
  fetchSuppliers,
  rejectSupplier,
  suspendSupplier,
  resumeSupplier,
  type MarketplaceSupplierView,
} from '../api';
import {
  SUPPLIER_MODEL_LABEL,
  SUPPLIER_STATUS_LABEL,
  SUPPLIER_STATUS_VARIANT,
} from '../types';
import { t } from 'src/shared/i18n';

/**
 * Реестр поставщиков на столе администратора. Все поставщики проходят через
 * реестр: модель работы, договор (номер + дата), статус допуска. Одобрение и
 * отклонение заявок — действие председателя (кнопки видны только ему). Прямое
 * добавление поставщика (сразу одобрен) — путь 2.
 */

const session = useSessionStore();
const { confirm } = useConfirm();
// Аккаунты кооперативных участков в поиске поставщика не показываются:
// участок поставщиком не бывает (замечание владельца 19.11.2026).
const branchStore = useBranchStore();
const branchAccounts = computed(() => branchStore.branches.map((b) => b.braname));
const isChairman = computed(() => session.isChairman);
const { registerAction } = useHeaderActions();

const items = ref<MarketplaceSupplierView[]>([]);
// true до первого запроса: иначе первый кадр до загрузки показывает пустое
// состояние вместо скелетона, и первая загрузка неотличима от пустого списка.
const loading = ref(true);
const acting = ref<string | null>(null);
const supplierOverlay = useQueryOverlay('supplier');

// Резолв ФИО/наименования организации по username (реестр несёт только
// member_account) — канон из NotificationJournalWidget. Кэш на компонент.
const supplierNames = ref<Record<string, string>>({});

function supplierName(username: string): string {
  return supplierNames.value[username] ?? '';
}

async function resolveSupplierNames(): Promise<void> {
  const usernames = [...new Set(items.value.map((i) => i.member_account).filter(Boolean))];
  const missing = usernames.filter((u) => !(u in supplierNames.value));
  if (!missing.length) return;
  await Promise.all(
    missing.map(async (username) => {
      let name = '';
      try {
        const account = await accountApi.getAccount(username);
        name = account
          ? (getName(account) ?? '').replace(/undefined/g, '').replace(/\s+/g, ' ').trim()
          : '';
      } catch {
        name = '';
      }
      supplierNames.value = { ...supplierNames.value, [username]: name };
    }),
  );
}

/**
 * Колонка решений появляется, только когда есть что решать: одобрить или
 * отклонить можно лишь заявку, и у прочих строк там стоял один прочерк на всю
 * ширину колонки (жалоба владельца 14.09.2026).
 */
const hasPendingRequests = computed(
  () => isChairman.value && items.value.some((row) => row.status === Zeus.MarketplaceSupplierStatus.PENDING),
);

const columns = computed<BaseTableColumn<MarketplaceSupplierView>[]>(() => [
  {
    key: 'member',
    label: t('marketplace.supplierRegistryPage.column.supplier'),
    width: '280px',
    sortable: true,
    field: (row) => supplierName(row.member_account) || row.member_account,
  },
  { key: 'model', label: t('marketplace.supplierRegistryPage.column.model'), width: '200px', sortable: true, field: 'model' },
  { key: 'contract', label: t('marketplace.supplierRegistryPage.column.contract'), width: '220px' },
  { key: 'status', label: t('marketplace.supplierRegistryPage.column.status'), width: '170px', sortable: true, field: 'status' },
  ...(hasPendingRequests.value
    ? [{ key: 'actions', label: t('marketplace.supplierRegistryPage.column.decision'), width: '230px' } as BaseTableColumn<MarketplaceSupplierView>]
    : []),
]);

const addOpen = ref(false);
const addMember = ref<string | undefined>(undefined);
const addNumber = ref('');
const addDate = ref('');
const adding = ref(false);
const canAdd = computed(
  () => Boolean(addMember.value) && addNumber.value.trim().length > 0 && addDate.value.length > 0,
);

async function load(): Promise<void> {
  loading.value = true;
  try {
    items.value = await fetchSuppliers();
    void resolveSupplierNames();
  } catch (e) {
    FailAlert(e);
  } finally {
    loading.value = false;
  }
}

async function onApprove(row: MarketplaceSupplierView): Promise<void> {
  acting.value = row.member_account;
  try {
    await approveSupplier({ member_account: row.member_account });
    SuccessAlert(t('marketplace.supplierRegistryPage.approveSuccessMessage'));
    await load();
  } catch (e) {
    FailAlert(e);
  } finally {
    acting.value = null;
  }
}

async function onReject(row: MarketplaceSupplierView): Promise<void> {
  acting.value = row.member_account;
  try {
    await rejectSupplier({ member_account: row.member_account });
    SuccessAlert(t('marketplace.supplierRegistryPage.rejectSuccessMessage'));
    await load();
  } catch (e) {
    FailAlert(e);
  } finally {
    acting.value = null;
  }
}

/** Приостановка действия договора — с подтверждением: поставщик сразу теряет допуск к работе. */
async function onSuspend(row: MarketplaceSupplierView): Promise<void> {
  const ok = await confirm({
    title: t('marketplace.supplierRegistryPage.suspendConfirmTitle'),
    message: t('marketplace.supplierRegistryPage.suspendConfirmMessage'),
    confirmLabel: t('marketplace.supplierDetailOverlay.suspendButton'),
    danger: true,
  });
  if (!ok) return;
  acting.value = row.member_account;
  try {
    await suspendSupplier({ member_account: row.member_account });
    SuccessAlert(t('marketplace.supplierRegistryPage.suspendSuccessMessage'));
    await load();
  } catch (e) {
    FailAlert(e);
  } finally {
    acting.value = null;
  }
}

async function onResume(row: MarketplaceSupplierView): Promise<void> {
  acting.value = row.member_account;
  try {
    await resumeSupplier({ member_account: row.member_account });
    SuccessAlert(t('marketplace.supplierRegistryPage.resumeSuccessMessage'));
    await load();
  } catch (e) {
    FailAlert(e);
  } finally {
    acting.value = null;
  }
}

async function onAdd(): Promise<void> {
  if (!canAdd.value) return;
  adding.value = true;
  try {
    await addSupplier({
      member_account: String(addMember.value),
      model: Zeus.MarketplaceSupplierModel.MEMBERSHIP,
      contract_number: addNumber.value.trim(),
      contract_date: addDate.value,
    });
    SuccessAlert(t('marketplace.supplierRegistryPage.addSuccessMessage'));
    addOpen.value = false;
    addMember.value = undefined;
    addNumber.value = '';
    addDate.value = '';
    await load();
  } catch (e) {
    FailAlert(e);
  } finally {
    adding.value = false;
  }
}

function contractLabel(row: MarketplaceSupplierView): string {
  if (!row.contract_number) return '—';
  return row.contract_date
    ? t('marketplace.supplierRegistryPage.contractNumberText', { number: row.contract_number, date: row.contract_date })
    : `№ ${row.contract_number}`;
}

onMounted(() => {
  if (!branchStore.branches.length) {
    void branchStore.loadBranches({ coopname: useSystemStore().info.coopname }).catch(() => undefined);
  }
  // Добавление поставщика — главное действие страницы, поэтому живёт в шапке
  // (канон), а пояснение — в общей карточке-подсказке, как на соседних столах.
  registerAction({
    id: 'mp-supplier-registry-add',
    component: AddSupplierButton,
    props: { onClick: () => (addOpen.value = true) },
    order: 1,
  });
  void load();
});

// Реестр поставщиков живёт по ленте: регистрация, проверка и блокировка
// поставщика видны сразу.
useLiveReload(marketLiveTables('supplier'), load);
</script>

<template lang="pug">
q-page.mp-role-admin.supplier-registry(role="region", :aria-label="$t('marketplace.supplierRegistryPage.pageAriaLabel')")
  PageHint(storage-key="mp:supplier-registry:banner-dismissed")
    | {{ $t('marketplace.supplierRegistryPage.introText1') }}
    | {{ $t('marketplace.supplierRegistryPage.introText2') }}

  BaseTable(
    v-if="loading || items.length",
    :columns="columns",
    :rows="items",
    row-key="id",
    hover,
    :loading="loading",
    :min-width="hasPendingRequests ? '1100px' : '880px'",
    sort-by="member",
    clickable-rows,
    @row-click="(row) => supplierOverlay.open(row.member_account)"
  )
    template(#cell-member="{ row }")
      IdentityCell(
        :account-name="row.member_account",
        :full-name="supplierName(row.member_account)"
      )
    template(#cell-model="{ row }")
      | {{ SUPPLIER_MODEL_LABEL[row.model] || row.model }}
    template(#cell-contract="{ row }")
      | {{ contractLabel(row) }}
    template(#cell-status="{ row }")
      BaseBadge(:variant="SUPPLIER_STATUS_VARIANT[row.status] || 'neutral'") {{ SUPPLIER_STATUS_LABEL[row.status] || row.status }}
    template(#cell-actions="{ row }")
      .cell-actions(v-if="row.status === Zeus.MarketplaceSupplierStatus.PENDING", @click.stop)
        BaseButton(
          variant="primary",
          size="sm",
          :loading="acting === row.member_account",
          @click="onApprove(row)"
        ) {{ $t('marketplace.supplierRegistryPage.approveButton') }}
        BaseButton(
          variant="ghost",
          size="sm",
          :disabled="acting === row.member_account",
          @click="onReject(row)"
        ) {{ $t('marketplace.supplierRegistryPage.rejectButton') }}

  EmptyState(
    v-else,
    :title="$t('marketplace.supplierRegistryPage.emptyTitle')",
    :body="$t('marketplace.supplierRegistryPage.emptyBody')"
  )
    template(#icon)
      q-icon(name="storefront", size="48px")

  BaseDialog(v-model="addOpen", :title="$t('marketplace.supplierRegistryPage.addDialogTitle')", size="md")
    template(#default)
      .supplier-registry__form
        //- Поставщик ищется среди пайщиков по ФИО, названию организации или
        //- аккаунту; в подсказке под именем стоит аккаунт — однофамильцев не
        //- перепутать (замечание владельца 19.11.2026). Высота и нижний отступ —
        //- как у полей договора: dense и место под подсказку (bottom-slots).
        UserSearchSelector(
          v-model="addMember",
          :label="$t('marketplace.supplierRegistryPage.accountLabel')",
          :exclude="branchAccounts",
          outlined,
          dense,
          bottom-slots
        )
        BaseInput(
          v-model="addNumber",
          :label="$t('marketplace.supplierRegistryPage.contractNumberLabel')",
          :placeholder="$t('marketplace.supplierRegistryPage.contractNumberPlaceholder')",
          :disabled="adding"
        )
        BaseInput(
          v-model="addDate",
          type="date",
          :label="$t('marketplace.supplierRegistryPage.contractDateLabel')",
          :disabled="adding"
        )
    template(#footer)
      BaseButton(variant="ghost", :disabled="adding", @click="addOpen = false") {{ $t('common.action.cancel') }}
      BaseButton(variant="primary", :loading="adding", :disabled="!canAdd", @click="onAdd") {{ $t('common.action.add') }}

  //- Карточка поставщика — оверлеем поверх реестра (?supplier= в адресе):
  //- отдельной страницы у поставщика нет, решение принимается здесь же
  SupplierDetailOverlay(
    :items="items",
    :can-moderate="isChairman",
    :acting="!!acting",
    :name-by-account="supplierNames",
    @approve="onApprove",
    @reject="onReject",
    @suspend="onSuspend",
    @resume="onResume"
  )
</template>

<style scoped lang="scss">
.supplier-registry {
  padding: var(--p-6, 24px);
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);

  &__form {
    display: flex;
    flex-direction: column;
    gap: var(--p-3, 12px);
  }
}
</style>
