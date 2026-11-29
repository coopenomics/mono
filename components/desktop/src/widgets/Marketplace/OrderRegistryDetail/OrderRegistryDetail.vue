<script lang="ts" setup>
/**
 * Карточка одного заказа для реестров — общая для стола администратора и
 * стола ПВЗ. Раньше это же содержимое раскрывалось прямо в строке таблицы;
 * теперь это отдельная страница на каждом столе, а сюда вынесено само
 * наполнение, чтобы правка в одном месте чинила оба стола (2026-08-04).
 *
 * Заказ загружается сама карточка (`marketplaceGetOrder`) — страницам стола
 * остаётся только маршрут, заголовок и возврат к своему реестру. Что именно
 * доступно смотрящему, решает бэкенд: администратор видит любой заказ
 * кооператива, ПВЗ — любой заказ своего участка.
 */
import { computed, ref, watch } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { marketLiveTables } from 'src/shared/lib/marketplace';
import { uiLocale, t } from 'src/shared/i18n';
import { FailAlert } from 'src/shared/api';
import { formatAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { marketplaceOrderSaleUnit } from 'src/shared/lib/consts/marketplace-units';
import { BaseBadge, BaseButton, BaseCard, CardListSkeleton, EmptyState } from '@coopenomics/ui-kit';
import { EntityIdBadge } from 'src/shared/ui';
import { ActivityTimeline, DataRow, type ActivityEvent } from 'src/shared/ui/domain';
import { ProcessDetailCard } from 'src/widgets/Process/ProcessDetailCard';
import { OfferGallery } from 'src/widgets/Marketplace/OfferGallery';
import { orderStatusDisplay } from 'src/widgets/Marketplace/OrderCard';
import { OrderSecurePartCard } from 'src/widgets/Marketplace/OrderSecurePartCard';
import { fetchOrder, type MarketplaceOrderDetailView } from 'src/entities/MarketplaceOrder';

const SUPPLY_PROCESS_TYPE = 'p.mkt.supply';

const props = withDefaults(
  defineProps<{
    coopname: string;
    orderId: string;
    /** Ссылка «открыть предложение» — скрыта, если у роли нет права смотреть карточку предложения (стол ПВЗ). */
    showOfferLink?: boolean;
  }>(),
  { showOfferLink: true }
);

const emit = defineEmits<{
  (e: 'offer-click', offerId: string): void;
}>();

const order = ref<MarketplaceOrderDetailView | null>(null);
const loading = ref(true);
const notFound = ref(false);

async function load(): Promise<void> {
  if (!props.orderId) return;
  loading.value = true;
  notFound.value = false;
  try {
    order.value = await fetchOrder(props.orderId);
  } catch (e) {
    order.value = null;
    notFound.value = true;
    FailAlert(e, t('marketplace.orderRegistryDetail.loadError'));
  } finally {
    loading.value = false;
  }
}

watch(() => props.orderId, () => void load(), { immediate: true });

const status = computed(() => (order.value ? orderStatusDisplay(order.value.status) : null));

const coverImages = computed(() => (order.value?.image_url ? [order.value.image_url] : []));

// Кол-во «как заказывал» (Эпик 18): по мере — базовое количество, упаковкой —
// число упаковок.
const saleUnit = computed(() =>
  order.value
    ? marketplaceOrderSaleUnit(order.value.quantity, order.value.unit_of_measure, order.value.package_size)
    : { units: 0, unitLabel: '' }
);

// Реестр показывает сумму, которую реально заплатил пайщик: себестоимость
// плюс членский взнос, зафиксированный в заказе, — не голую себестоимость.
const totalWithFee = computed(() =>
  order.value ? formatAsset2Digits(order.value.total_cost_with_fee) : '—'
);

const ordererTitle = computed(
  () => order.value?.orderer_name || order.value?.orderer_account || '—'
);
const supplierTitle = computed(
  () => order.value?.supplier_name || order.value?.supplier_account || '—'
);

function formatDate(d: unknown): string {
  if (d === null || d === undefined) return '—';
  const parsed = new Date(String(d));
  return Number.isNaN(parsed.getTime())
    ? String(d)
    : parsed.toLocaleString(uiLocale(), {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
      });
}

// Состояние заказа — канонической лентой ActivityTimeline: показываем только
// НАСТУПИВШИЕ вехи с датами (текущий статус виден бейджем в шапке). Причина
// (last_status_reason) — это описание соответствующего события (отмены/отказа),
// а не отдельная неподписанная строка «Причина» (непонятно «причина чего»).
const events = computed<ActivityEvent[]>(() => {
  const o = order.value;
  if (!o) return [];
  const ev: ActivityEvent[] = [];
  const placed = o.blocked_at ?? o.created_at;
  if (placed) {
    ev.push({ id: 'placed', type: 'create', icon: 'shopping_cart', title: t('marketplace.orderRegistryDetail.eventPlaced'), date: formatDate(placed) });
  }
  if (o.accepted_at) {
    ev.push({ id: 'accepted', type: 'update', icon: 'inventory_2', title: t('marketplace.orderRegistryDetail.eventAccepted'), actor: supplierTitle.value, date: formatDate(o.accepted_at) });
  }
  // Веха выдачи — момент, когда заказчик подписал заявление о возврате паевого
  // взноса имуществом: с него начинается решение совета и акт. Прежние отметки
  // подписей председателя и заказчика жили в членской модели и вместе с ней
  // сняты, отдельного времени приёмки у заказа больше нет.
  if (o.issue_statement_at) {
    ev.push({ id: 'issue-statement', type: 'sign', title: t('marketplace.orderRegistryDetail.eventIssueStatement'), actor: ordererTitle.value, date: formatDate(o.issue_statement_at) });
  }
  if (o.received_at) {
    ev.push({ id: 'issued', type: 'sign', title: t('marketplace.orderRegistryDetail.eventReceived'), actor: ordererTitle.value, date: formatDate(o.received_at) });
  }
  if (o.cancelled_at) {
    ev.push({ id: 'cancelled', type: 'reject', title: orderStatusDisplay(o.status).label, description: o.last_status_reason || undefined, date: formatDate(o.cancelled_at) });
  } else if (o.last_status_reason) {
    ev.push({ id: 'reason', type: 'comment', title: t('marketplace.orderRegistryDetail.eventStatusComment'), description: o.last_status_reason, date: formatDate(o.updated_at) });
  }
  return ev;
});

function goToOffer(): void {
  if (!order.value?.offer_id) return;
  emit('offer-click', order.value.offer_id);
}

// Карточка заказа живёт по ленте: смена состояния видна сразу.
useLiveReload(marketLiveTables('order'), load);
</script>

<template lang="pug">
.order-registry-detail(role="region", :aria-label="$t('marketplace.orderRegistryDetail.title')")
  //- Канон: каркас, а не спиннер поверх пустоты — по кружку не видно, что
  //- именно грузится и сколько там будет содержимого.
  CardListSkeleton(v-if="loading && !order", :count="2")

  EmptyState(
    v-if="notFound && !loading",
    :title="$t('marketplace.orderRegistryDetail.notFoundTitle')",
    :body="$t('marketplace.orderRegistryDetail.notFoundBody')"
  )
    template(#icon)
      q-icon(name="receipt_long", size="48px")

  template(v-if="order")
    BaseCard.order-registry-detail__card
      .order-registry-detail__hero
        .order-registry-detail__cover
          OfferGallery(
            :images="coverImages",
            :alt="order.product_name || $t('marketplace.orderRegistryDetail.productAltFallback')",
            height="100%",
            placeholder-icon-size="40px"
          )

        .order-registry-detail__info
          .order-registry-detail__top
            .t-h2.order-registry-detail__title {{ order.product_name || $t('marketplace.orderRegistryDetail.productTitleFallback') }}
            BaseBadge(v-if="status", :variant="status.variant") {{ status.label }}

          .order-registry-detail__sub
            EntityIdBadge(:rawId="order.id.slice(0, 8)", copy-on-click)
            span(aria-hidden="true") ·
            span {{ formatDate(order.created_at) }}

          .order-registry-detail__facts
            .order-registry-detail__fact
              .order-registry-detail__fact-label {{ $t('marketplace.orderRegistryDetail.totalLabel') }}
              .order-registry-detail__fact-value--money {{ totalWithFee }}
            .order-registry-detail__fact
              .order-registry-detail__fact-label {{ $t('marketplace.orderRegistryDetail.quantityLabel') }}
              .order-registry-detail__fact-value {{ saleUnit.units }} {{ saleUnit.unitLabel }}
            .order-registry-detail__fact
              .order-registry-detail__fact-label {{ $t('marketplace.orderRegistryDetail.unitPriceLabel') }}
              .order-registry-detail__fact-value {{ formatAsset2Digits(order.price_per_unit) }}

          .order-registry-detail__actions(v-if="props.showOfferLink && order.offer_id")
            BaseButton(variant="secondary", size="sm", @click="goToOffer")
              template(#icon-left)
                q-icon(name="open_in_new", size="16px")
              | {{ $t('marketplace.orderRegistryDetail.openOfferButton') }}

    //- Обеспечительная часть: сколько, в каком состоянии и когда станет
    //- членским взносом участка — сразу под суммой заказа.
    OrderSecurePartCard.order-registry-detail__card(v-if="order.secure_part", :part="order.secure_part")

    BaseCard.order-registry-detail__card
      template(#head)
        .t-h3 {{ $t('marketplace.orderRegistryDetail.partiesTitle') }}
      DataRow(:label="$t('marketplace.orderRegistryDetail.ordererLabel')", :value="ordererTitle")
      DataRow(:label="$t('marketplace.orderRegistryDetail.supplierLabel')", :value="supplierTitle")
      DataRow(
        v-if="order.delivery_point_name || order.delivery_point_address",
        :label="$t('marketplace.orderRegistryDetail.deliveryPointLabel')",
        :value="[order.delivery_point_name, order.delivery_point_address].filter(Boolean).join(', ')"
      )

    BaseCard.order-registry-detail__card(v-if="events.length")
      template(#head)
        .t-h3 {{ $t('marketplace.orderRegistryDetail.timelineTitle') }}
      ActivityTimeline(:events="events")

    //- Документы + операции + проводки процесса заказа (общий виджет).
    //- order_hash = хэш процесса p.mkt.supply. Без перехода в чужие реестры.
    ProcessDetailCard(
      v-if="order.order_hash",
      :coopname="props.coopname",
      :process-hash="order.order_hash",
      :process-type="SUPPLY_PROCESS_TYPE"
    )
    .text-body2.text-grey-7(v-else) {{ $t('marketplace.orderRegistryDetail.processHashUnavailable') }}
</template>

<style scoped lang="scss">
.order-registry-detail {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
  min-height: 120px;

  &__card {
    width: 100%;
  }

  &__hero {
    display: flex;
    gap: var(--p-4, 16px);
    align-items: flex-start;
  }

  &__cover {
    flex: 0 0 140px;
    width: 140px;
    height: 140px;
    border-radius: var(--p-r-md, 12px);
    overflow: hidden;
    background: var(--p-surface-2);
  }

  &__info {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--p-2, 8px);
  }

  &__top {
    display: flex;
    align-items: center;
    gap: var(--p-2, 8px);
    flex-wrap: wrap;
  }

  &__title {
    margin: 0;
  }

  &__sub {
    display: flex;
    align-items: center;
    gap: var(--p-2, 8px);
    flex-wrap: wrap;
    color: var(--p-ink-3);
    font-size: var(--p-fs-sm, 13px);
  }

  &__facts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--p-5, 20px);
    margin-top: var(--p-2, 8px);
  }

  &__fact-label {
    color: var(--p-ink-3);
    font-size: var(--p-fs-sm, 13px);
  }

  &__fact-value {
    font-weight: 600;
  }

  &__fact-value--money {
    font-family: var(--p-mono);
    font-weight: 600;
  }

  &__actions {
    margin-top: var(--p-2, 8px);
  }
}

@media (max-width: 768px) {
  .order-registry-detail__hero {
    flex-direction: column;
  }

  .order-registry-detail__cover {
    flex: 0 0 auto;
    width: 100%;
    height: 180px;
  }
}
</style>
