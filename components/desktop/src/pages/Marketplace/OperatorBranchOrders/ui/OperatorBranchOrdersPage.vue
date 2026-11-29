<script lang="ts" setup>
/**
 * Реестр заказов, идущих на кооперативный участок (стол ПВЗ). Backend:
 * marketplaceListBranchOrders (Order:read:own-KU). Таблица и фильтр — общий
 * виджет OrdersRegistryTable (тот же, что у стола администратора) — правка
 * вёрстки в одном месте чинит оба стола. Строка открывает страницу заказа
 * участка; на неё же ведёт ссылка из движения в «Экономике участка».
 */
import { computed, onMounted, ref, watch } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { marketLiveTables } from 'src/shared/lib/marketplace';
import { useRoute } from 'vue-router';
import { FailAlert } from 'src/shared/api';
import { OperatorBranchBar, useOperatorBranchStore } from 'src/entities/OperatorBranch';
import { EmptyState } from '@coopenomics/ui-kit';
import { PageHint, StatusFilterButton } from 'src/shared/ui/domain';
import {
  ORDER_REGISTRY_FILTERS,
  OrdersRegistryTable,
  type OrderRegistryStatusView,
  type OrderRegistryView,
} from 'src/widgets/Marketplace/OrdersRegistryTable';
import { useHeaderActions } from 'src/shared/hooks';
import { OrderRegistryOverlay } from 'src/widgets/Marketplace/OrderRegistryOverlay';
import { useQueryOverlay } from 'src/shared/lib/navigation';
import { fetchBranchOrders } from '../api';
import { t } from 'src/shared/i18n';

const route = useRoute();
const store = useOperatorBranchStore();
const { registerAction } = useHeaderActions();
const orderOverlay = useQueryOverlay('order');

const coopname = computed(() => String(route.params.coopname ?? ''));
const braname = computed(() => store.activeBraname ?? '');

const items = ref<OrderRegistryView[]>([]);
const loading = ref(true);
const statusFilter = ref<OrderRegistryStatusView[]>([]);
const pagination = ref({ page: 1, rowsPerPage: 50, rowsNumber: 0 });

let lastRequestId = 0;

async function reload(): Promise<void> {
  pagination.value.page = 1;
  await load();
}

async function load(): Promise<void> {
  if (!braname.value) return;
  const myId = ++lastRequestId;
  loading.value = true;
  try {
    const resp = await fetchBranchOrders(braname.value, {
      statuses: statusFilter.value.length ? statusFilter.value : undefined,
      page: pagination.value.page,
      limit: pagination.value.rowsPerPage,
      sortOrder: 'DESC',
    });
    if (myId !== lastRequestId) return;
    items.value = resp.items ?? [];
    pagination.value.rowsNumber = resp.totalCount ?? 0;
  } catch (e) {
    if (myId === lastRequestId) FailAlert(e, t('marketplace.operatorBranchOrders.loadError'));
  } finally {
    if (myId === lastRequestId) loading.value = false;
  }
}

// Заказ открывается оверлеем поверх реестра: страница пагинации и фильтр
// статусов остаются на месте, полная страница — по кнопке в оверлее
function goToOrder(orderId: string): void {
  orderOverlay.open(orderId);
}

function onStatusFilterUpdate(value: OrderRegistryStatusView[]): void {
  statusFilter.value = value;
  void reload();
}

function onRequest(props: { pagination: { page: number; rowsPerPage: number; rowsNumber?: number } }): void {
  pagination.value = {
    page: props.pagination.page,
    rowsPerPage: props.pagination.rowsPerPage,
    rowsNumber: props.pagination.rowsNumber ?? pagination.value.rowsNumber,
  };
  void load();
}

onMounted(async () => {
  // Фильтр по состоянию — кнопкой в шапке (канон: действия страницы в топбаре).
  registerAction({
    id: 'mp-branch-orders-filter',
    component: StatusFilterButton,
    props: {
      options: ORDER_REGISTRY_FILTERS,
      selected: statusFilter,
      onChange: onStatusFilterUpdate,
    },
    order: 1,
  });
  await store.ensureLoaded(coopname.value);
  void load();
});

watch(braname, () => void load());

// Заказы участка живут по ленте: смена состояния заказа перечитывает
// показанную страницу.
useLiveReload(marketLiveTables('order'), load);
</script>

<template lang="pug">
q-page.operator-orders
  OperatorBranchBar

  EmptyState(
    v-if='store.loaded && !store.isOperator',
    :title='$t("marketplace.operatorBranchOrders.notOperatorTitle")',
    :body='$t("marketplace.operatorBranchOrders.notOperatorBody")'
  )
    template(#icon)
      q-icon(name='receipt_long', size='48px')

  template(v-else)
    PageHint(storage-key="mp:operator-orders:banner-dismissed")
      | {{ $t('marketplace.operatorBranchOrders.hintText') }}

    OrdersRegistryTable(
      :items="items",
      :loading="loading",
      :pagination="pagination",
      :show-offer-link="false",
      @order-click="goToOrder",
      @request="onRequest"
    )

    OrderRegistryOverlay(
      :coopname="coopname",
      :show-offer-link="false",
      full-page-route-name="marketplace-pvz-order-detail"
    )
</template>

<style scoped lang="scss">
.operator-orders {
  padding: var(--p-6, 24px);
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
}

@media (max-width: 768px) {
  .operator-orders {
    padding: var(--p-4, 16px);
  }
}
</style>
