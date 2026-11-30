<script setup lang="ts">
import { Zeus } from '@coopenomics/sdk';
import { computed, onMounted, ref, watch } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useFirstLoad } from 'src/shared/lib/composables';
import { date } from 'quasar';
import { BaseBadge, BaseButton, BaseCard, BaseDialog, BaseInput, BaseTable, EmptyState } from '@coopenomics/ui-kit';
import type { BaseTableColumn } from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { formatAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { floorDecimalString } from 'src/shared/lib/utils/floorDecimalString';
import { marketplaceOrderSaleUnitLabel } from 'src/shared/lib/consts/marketplace-units';
import { marketLiveTables } from 'src/shared/lib/marketplace';
import {
  listStock,
  publishStock,
  unpublishStock,
  type MarketplaceInventoryItemView,
} from 'src/pages/Marketplace/OperatorOwnWarehouse/api';
import { t } from 'src/shared/i18n';

/**
 * Остаток кооператива на складе КУ (requirement 76): обезличенные позиции,
 * оставшиеся после недовыдач и отказов. Оператор публикует их в каталог
 * предложением от кооператива (цена прибытия или уценка) и снимает с витрины.
 * Зарезервированные под заказы со склада позиции показываются, но не трогаются.
 */

// Раздел живёт под собственным табом на складе КУ (не карточкой, которая
// то появляется, то исчезает в зависимости от наличия остатков — жалоба
// 2026-08-02), поэтому наружу отдаём счётчик для бейджа таба.
const emit = defineEmits<{ (e: 'count', value: number): void }>();

const items = ref<MarketplaceInventoryItemView[]>([]);
const loading = ref(true);
/** Скелетон — только на первой загрузке; дочитка обновляет молча. */
const firstLoad = useFirstLoad(loading);
const selected = ref<Set<string>>(new Set());
watch(items, (v) => emit('count', v.length), { immediate: true });

// Выбор ведём своей колонкой, а не галочками таблицы: зарезервированную под
// заказ позицию выбирать нельзя, и встроенный выбор таблицы такого различия
// не делает.
const columns: BaseTableColumn<MarketplaceInventoryItemView>[] = [
  { key: 'pick', label: '', width: '56px' },
  { key: 'product', label: t('marketplace.coopStockSection.column.product'), width: '280px', sortable: true, field: 'product_name_snapshot' },
  { key: 'quantity', label: t('marketplace.coopStockSection.column.quantity'), width: '130px', numeric: true },
  { key: 'price', label: t('marketplace.coopStockSection.column.arrivalPrice'), width: '160px', numeric: true },
  { key: 'expiry', label: t('marketplace.coopStockSection.column.expiry'), width: '130px', nowrap: true },
  { key: 'state', label: t('marketplace.coopStockSection.column.state'), width: '170px' },
];

const publishDialogOpen = ref(false);
const publishPrice = ref('');
// Скоропорт с докладки обычно не возвращают — 0 дней безопасный дефолт;
// оператор ПВЗ переопределяет на своё усмотрение перед публикацией.
const publishWarrantyDays = ref('0');
const publishing = ref(false);

async function reload(): Promise<void> {
  loading.value = true;
  try {
    items.value = await listStock();
    // Снятые/ушедшие позиции выкидываем из выбора.
    const ids = new Set(items.value.map((i) => i.id));
    selected.value = new Set([...selected.value].filter((id) => ids.has(id)));
  } catch (e) {
    FailAlert(e);
  } finally {
    loading.value = false;
  }
}

onMounted(() => void reload());
useLiveReload(marketLiveTables('stock', 'offer'), () => reload());

type StockState = 'free' | 'published' | 'reserved';
function stateOf(i: MarketplaceInventoryItemView): StockState {
  if (i.reserved_order_id) return 'reserved';
  if (i.published_offer_id) return 'published';
  return 'free';
}
const STATE_BADGE: Record<StockState, { label: string; variant: 'neutral' | 'pos' | 'info' }> = {
  free: { label: t('marketplace.coopStockSection.stateFree'), variant: 'neutral' },
  published: { label: t('marketplace.coopStockSection.stateOnDisplay'), variant: 'pos' },
  reserved: { label: t('marketplace.coopStockSection.stateReserved'), variant: 'info' },
};

function isWarrantyReturn(i: MarketplaceInventoryItemView): boolean {
  return i.origin === Zeus.MarketplaceInventoryOrigin.WARRANTY_RETURN;
}

const selectedItems = computed(() => items.value.filter((i) => selected.value.has(i.id)));
// Возвращённое по гарантии публикуется как обычный остаток, но оператор обязан
// понимать, что выставляет на витрину имущество, по которому была рекламация.
const selectedWarrantyReturns = computed(() => selectedItems.value.filter(isWarrantyReturn));
const selectedFree = computed(() => selectedItems.value.filter((i) => stateOf(i) === 'free'));
const selectedPublished = computed(() =>
  selectedItems.value.filter((i) => stateOf(i) === 'published'),
);

function toggle(id: string): void {
  const next = new Set(selected.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selected.value = next;
}

function quantityLabel(i: MarketplaceInventoryItemView): string {
  return marketplaceOrderSaleUnitLabel(i.quantity_per_label, i.unit_of_measure, i.package_size);
}

function expiryLabel(i: MarketplaceInventoryItemView): string {
  return i.expiry_date ? date.formatDate(i.expiry_date as unknown as string, 'DD.MM.YYYY') : '—';
}

function openPublishDialog(): void {
  // Префилл цены — цена прибытия первой выбранной позиции (база уценки).
  // Урезаем до 2 знаков (asset на цепи — precision 4, «100.0000» выглядело
  // неотформатированным полем ввода); floorDecimalString — truncate, не
  // round, и отдаёт точку, а не запятую — годится и на отправку в мутацию.
  const arrivalPrice = selectedFree.value.find((i) => i.arrival_price)?.arrival_price;
  publishPrice.value = arrivalPrice ? floorDecimalString(arrivalPrice, 2) : '';
  publishWarrantyDays.value = '0';
  publishDialogOpen.value = true;
}

async function confirmPublish(): Promise<void> {
  publishing.value = true;
  try {
    await publishStock({
      inventory_ids: selectedFree.value.map((i) => i.id),
      price_per_unit: publishPrice.value ? publishPrice.value : null,
      warranty_days: publishWarrantyDays.value !== '' ? Number(publishWarrantyDays.value) : null,
    });
    SuccessAlert(t('marketplace.coopStockSection.publishedHint'));
    publishDialogOpen.value = false;
    selected.value = new Set();
    await reload();
  } catch (e) {
    FailAlert(e);
  } finally {
    publishing.value = false;
  }
}

async function unpublishSelected(): Promise<void> {
  try {
    const affected = await unpublishStock({
      inventory_ids: selectedPublished.value.map((i) => i.id),
    });
    SuccessAlert(t('marketplace.coopStockSection.unpublishedMessage', { count: affected }));
    selected.value = new Set();
    await reload();
  } catch (e) {
    FailAlert(e);
  }
}
</script>

<template lang="pug">
EmptyState(
  v-if='!firstLoad && !items.length',
  :title='$t("marketplace.coopStockSection.emptyTitle")',
  :body='$t("marketplace.coopStockSection.emptyBody")'
)
  template(#icon)
    q-icon(name='warehouse', size='48px')

BaseCard.coop-stock(v-else)
  template(#head)
    .coop-stock__head
      q-icon(name='warehouse', size='22px')
      span.coop-stock__title {{ $t('marketplace.coopStockSection.sectionTitle') }}
      span.coop-stock__hint {{ $t('marketplace.coopStockSection.sectionHint') }}
  template(#actions)
    .coop-stock__actions
      BaseButton(
        v-if='selectedPublished.length',
        variant='ghost',
        size='sm',
        @click='unpublishSelected'
      ) {{ $t('marketplace.coopStockSection.unpublishButton', { count: selectedPublished.length }) }}
      BaseButton(
        v-if='selectedFree.length',
        variant='primary',
        size='sm',
        @click='openPublishDialog'
      ) {{ $t('marketplace.coopStockSection.publishButton', { count: selectedFree.length }) }}

  BaseTable(
    :columns='columns',
    :rows='items',
    row-key='id',
    hover,
    min-width='930px',
    sort-by='product'
  )
    template(#cell-pick='{ row }')
      q-checkbox(
        :model-value='selected.has(row.id)',
        :disable='stateOf(row) === "reserved"',
        dense,
        @update:model-value='toggle(row.id)'
      )
    template(#cell-product='{ row }')
      | {{ row.product_name_snapshot }}
      BaseBadge.q-ml-sm(v-if='isWarrantyReturn(row)', variant='warn', size='sm') {{ $t('marketplace.coopStockSection.warrantyReturnLabel') }}
    template(#cell-quantity='{ row }')
      | {{ quantityLabel(row) }}
    template(#cell-price='{ row }')
      | {{ row.arrival_price ? formatAsset2Digits(row.arrival_price) + ' ₽' : '—' }}
    template(#cell-expiry='{ row }')
      | {{ expiryLabel(row) }}
    template(#cell-state='{ row }')
      BaseBadge(:variant='STATE_BADGE[stateOf(row)].variant', size='sm')
        | {{ STATE_BADGE[stateOf(row)].label }}

BaseDialog(
  v-model='publishDialogOpen',
  :title='$t("marketplace.coopStockSection.publishDialogTitle")'
)
  .coop-stock__publish
    p.coop-stock__publish-note
      | {{ $t('marketplace.coopStockSection.publishText1') }}
      | {{ $t('marketplace.coopStockSection.publishText2') }}
      | {{ $t('marketplace.coopStockSection.publishText3') }}
    .banner.banner--warn(v-if='selectedWarrantyReturns.length')
      q-icon.banner__icon(name='assignment_return', size='18px')
      .banner__body
        | {{ $t('marketplace.coopStockSection.publishWarrantyNotice1') }}
        | {{ $t('marketplace.coopStockSection.publishWarrantyNotice2', { count: selectedWarrantyReturns.length }) }}
        | {{ $t('marketplace.coopStockSection.publishWarrantyNotice3') }}
    BaseInput(
      v-model='publishPrice',
      :label='$t("marketplace.coopStockSection.unitPriceLabel")',
      type='number',
      :hint='$t("marketplace.coopStockSection.unitPriceHint")'
    )
    BaseInput(
      v-model='publishWarrantyDays',
      :label='$t("marketplace.coopStockSection.warrantyDaysLabel")',
      type='number',
      :hint='$t("marketplace.coopStockSection.warrantyDaysHint")'
    )
    .coop-stock__publish-actions
      BaseButton(variant='ghost', @click='publishDialogOpen = false') {{ $t('marketplace.coopStockSection.cancelButton') }}
      BaseButton(variant='primary', :loading='publishing', @click='confirmPublish')
        | {{ $t('marketplace.coopStockSection.publishSubmit', { count: selectedFree.length }) }}
</template>

<style scoped lang="scss">
.coop-stock {
  &__head {
    display: flex;
    align-items: center;
    gap: var(--p-2, 8px);
    min-width: 0;

    .q-icon {
      color: var(--p-primary);
    }
  }

  &__title {
    font-weight: 600;
    color: var(--p-ink);
  }

  &__hint {
    font-size: var(--p-fs-meta, 12px);
    color: var(--p-ink-3);
  }

  &__actions {
    display: flex;
    gap: var(--p-2, 8px);
  }

  &__publish {
    display: flex;
    flex-direction: column;
    gap: var(--p-3, 12px);

    &-note {
      margin: 0;
      font-size: var(--p-fs-body-sm, 13px);
      color: var(--p-ink-2);
    }

    &-actions {
      display: flex;
      justify-content: space-between;
    }
  }
}
</style>
