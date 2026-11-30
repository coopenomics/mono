<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { Queries, Zeus } from '@coopenomics/sdk';
import { client } from 'src/shared/api/client';
import { BaseBadge, BaseButton, BaseSelect } from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { formatAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { marketplaceOrderUnitLabel, MarketplaceSaleForm, type MarketplaceUnitOfMeasure } from 'src/shared/lib/consts';
import { marketLiveTables, saleQuantityStep, quantizeSaleQuantity } from 'src/shared/lib/marketplace';
import {
  createStockProposal,
  cancelStockProposal,
  getStockIssuancePayloads,
  listStockProposals,
  type MarketplaceStockProposalView,
} from 'src/pages/Marketplace/OperatorIssuance/api';
import { t } from 'src/shared/i18n';


/**
 * Докладка у стойки выдачи (requirement 76): оператор накидывает пайщику
 * опубликованный остаток склада своего КУ. Пайщику немедленно уходит
 * предложение (websocket) — принимает он сам в своём кабинете; здесь виден
 * live-статус, и до решения пайщика предложение можно отозвать и
 * переформировать.
 */
const props = defineProps<{
  braname: string;
  memberAccount: string;
}>();

/** Сколько позиций со склада участка можно предложить — родитель строит по этому пустое состояние. */
const emit = defineEmits<{ (e: 'loaded', count: number): void }>();

interface CoopStockPackage {
  id: string;
  size: number;
  price: string;
  label: string | null;
  is_default: boolean;
  /** Свободно упаковок этого вида — остаток ведётся на упаковке. */
  quantity_available: number;
}

type CoopStockOffer = {
  id: string;
  product_name: string;
  price_per_unit: string;
  quantity_available: number;
  stock_braname: string | null;
  sale_form: MarketplaceSaleForm;
  unit_of_measure: MarketplaceUnitOfMeasure;
  packages: CoopStockPackage[];
};

const offers = ref<CoopStockOffer[]>([]);
const offersLoading = ref(false);
// Эпик 18: количество — базовое при отпуске по мере, число упаковок при
// отпуске упаковкой (тот же контракт, что и в корзине/AddToCartDialog).
const quantities = ref<Record<string, number>>({});
const selectedPackageId = ref<Record<string, string | null>>({});
const sending = ref(false);
const proposals = ref<MarketplaceStockProposalView[]>([]);

const activeProposals = computed(() =>
  proposals.value.filter(
    (p) => p.member_account === props.memberAccount && p.status === Zeus.MarketplaceStockProposalStatus.PROPOSED,
  ),
);

function isPackaged(offer: CoopStockOffer): boolean {
  return offer.sale_form === MarketplaceSaleForm.PACKAGED;
}

function unitLabel(offer: CoopStockOffer): string {
  return marketplaceOrderUnitLabel(offer.unit_of_measure);
}

function packageOptions(offer: CoopStockOffer): Array<{ value: string; label: string }> {
  return offer.packages.map((p) => {
    const sizeLabel = `${String(p.size).replace('.', ',')} ${unitLabel(offer)}`;
    return { value: p.id, label: p.label ? `${p.label} — ${sizeLabel}` : t('marketplace.stockRestockPanel.packageLabel', { size: sizeLabel }) };
  });
}

function selectedPackage(offer: CoopStockOffer): CoopStockPackage | null {
  const id = selectedPackageId.value[offer.id];
  return offer.packages.find((p) => p.id === id) ?? null;
}

// Цена за единицу отпуска: по мере — за базовую единицу; упаковкой — за упаковку.
function unitPrice(offer: CoopStockOffer): string {
  return isPackaged(offer) ? (selectedPackage(offer)?.price ?? '0') : offer.price_per_unit;
}

// Максимум в единице отпуска (упаковки при упаковке, иначе базовые единицы).
function maxQty(offer: CoopStockOffer): number {
  if (!isPackaged(offer)) return offer.quantity_available;
  // Остаток по упаковкам: сколько свободно именно этой упаковки.
  return selectedPackage(offer)?.quantity_available ?? 0;
}

function ensureDefaultPackage(offer: CoopStockOffer): void {
  if (!isPackaged(offer) || selectedPackageId.value[offer.id] !== undefined) return;
  const def = offer.packages.find((p) => p.is_default) ?? offer.packages[0] ?? null;
  selectedPackageId.value = { ...selectedPackageId.value, [offer.id]: def?.id ?? null };
}

function onPackageChange(offer: CoopStockOffer, packageId: string | number | null): void {
  selectedPackageId.value = { ...selectedPackageId.value, [offer.id]: packageId as string | null };
  // Смена упаковки меняет максимум/шаг — сбрасываем набранное количество.
  quantities.value = { ...quantities.value, [offer.id]: 0 };
}

const composedLines = computed(() =>
  offers.value
    .map((o) => ({
      offer: o,
      quantity: quantities.value[o.id] ?? 0,
      package_id: isPackaged(o) ? (selectedPackageId.value[o.id] ?? null) : null,
    }))
    .filter((l) => l.quantity > 0),
);
const composedTotal = computed(() =>
  composedLines.value
    .reduce((sum, l) => sum + l.quantity * Number.parseFloat(unitPrice(l.offer)), 0)
    .toFixed(4),
);

async function loadOffers(): Promise<void> {
  offersLoading.value = true;
  try {
    const { [Queries.Marketplace.ListCatalog.name]: page } = await client.Query(
      Queries.Marketplace.ListCatalog.query,
      { variables: { input: { delivery_braname: props.braname, page: 1, limit: 200 } } },
    );
    // Со стойки докладываются только предложения кооператива СО СКЛАДА этого КУ.
    offers.value = (page.items as CoopStockOffer[]).filter(
      (o) => o.stock_braname === props.braname && o.quantity_available > 0,
    );
    offers.value.forEach(ensureDefaultPackage);
    emit('loaded', offers.value.length);
  } catch (e) {
    FailAlert(e);
  } finally {
    offersLoading.value = false;
  }
}

async function loadProposals(): Promise<void> {
  try {
    proposals.value = await listStockProposals({
      braname: props.braname,
      statuses: [Zeus.MarketplaceStockProposalStatus.PROPOSED],
    });
  } catch {
    proposals.value = [];
  }
}

function bump(offer: CoopStockOffer, sign: 1 | -1): void {
  const step = saleQuantityStep(offer);
  const current = quantities.value[offer.id] ?? 0;
  const next = Math.max(0, Math.min(maxQty(offer), quantizeSaleQuantity(offer, current + sign * step)));
  quantities.value = { ...quantities.value, [offer.id]: next };
}

async function sendProposal(): Promise<void> {
  sending.value = true;
  try {
    // Двухфазно (канон — см. IssueActOpenDialog.vue): сначала бэк готовит по
    // каждой строке order_hash и снапшоты, затем бандл уходит на создание
    // предложения. Оператор ничего не подписывает — его подпись закрывающая,
    // после акта пайщика. До подписи пайщика в блокчейне ничего не происходит.
    const payloads = await getStockIssuancePayloads({
      braname: props.braname,
      member_account: props.memberAccount,
      items: composedLines.value.map((l) => ({
        offer_id: l.offer.id,
        quantity: l.quantity,
        package_id: l.package_id,
      })),
    });
    const items = payloads.map((p) => ({
      offer_id: p.offer_id,
      quantity: p.quantity,
      package_id: p.package_id,
      order_hash: p.order_hash,
    }));
    await createStockProposal({
      braname: props.braname,
      member_account: props.memberAccount,
      items,
    });
    SuccessAlert(t('marketplace.stockRestockPanel.proposalSentSuccess'));
    quantities.value = {};
    await loadProposals();
  } catch (e) {
    FailAlert(e);
  } finally {
    sending.value = false;
  }
}

async function withdraw(p: MarketplaceStockProposalView): Promise<void> {
  try {
    await cancelStockProposal(p.id);
    SuccessAlert(t('marketplace.stockRestockPanel.proposalWithdrawnSuccess'));
    await loadProposals();
  } catch (e) {
    FailAlert(e);
  }
}

// Live: пайщик принял/отказался → статус у стойки обновляется немедленно;
// принятие также создаёт заказы — родительская лента перечитается сама.
useLiveReload(marketLiveTables('stock', 'offer'), async () => {
    await loadProposals();
    await loadOffers();
  });

onMounted(() => {
  void loadOffers();
  void loadProposals();
});
watch(
  () => props.memberAccount,
  () => {
    quantities.value = {};
    selectedPackageId.value = {};
    void loadProposals();
  },
);
</script>

<template lang="pug">
.restock(v-if='offers.length || activeProposals.length')
  .restock__title
    q-icon(name='add_shopping_cart', size='18px')
    span {{ $t('marketplace.stockRestockPanel.restockButton') }}

  //- Уже отправленное предложение: live-статус + отзыв до решения пайщика.
  .restock__pending(v-for='p in activeProposals', :key='p.id')
    .restock__pending-info
      span.restock__pending-label {{ $t('marketplace.stockRestockPanel.pendingMemberDecision') }}
      span.restock__pending-items
        | {{ p.items.map((i) => `${i.product_name} ×${i.quantity}${i.package_label ? ' ' + i.package_label : ''}`).join(', ') }}
      span.restock__pending-total {{ formatAsset2Digits(p.total_cost) }} ₽
    BaseButton(variant='ghost', size='sm', @click='withdraw(p)') {{ $t('marketplace.stockRestockPanel.withdrawButton') }}

  //- Накидка нового предложения из опубликованного остатка этого КУ.
  template(v-if='!activeProposals.length')
    .restock__offer(v-for='o in offers', :key='o.id')
      .restock__offer-info
        span.restock__offer-name {{ o.product_name }}
        span.restock__offer-meta(v-if='!isPackaged(o)')
          | {{ $t('marketplace.stockRestockPanel.priceAvailabilityLabel', { price: formatAsset2Digits(o.price_per_unit), available: o.quantity_available, unit: unitLabel(o) }) }}
        span.restock__offer-meta(v-else-if='selectedPackage(o)')
          | {{ $t('marketplace.stockRestockPanel.packagePriceAvailabilityLabel', { price: formatAsset2Digits(selectedPackage(o)?.price ?? '0'), available: maxQty(o) }) }}

      BaseSelect(
        v-if='isPackaged(o)',
        :model-value='selectedPackageId[o.id] ?? null',
        :options='packageOptions(o)',
        :label='$t("marketplace.stockRestockPanel.packageFieldLabel")',
        @update:model-value='(v) => onPackageChange(o, v)'
      )

      .restock__offer-qty
        BaseButton(variant='ghost', size='sm', :disabled='!(quantities[o.id] ?? 0)', @click='bump(o, -1)')
          q-icon(name='remove', size='16px')
        span.restock__offer-count {{ quantities[o.id] ?? 0 }}
        BaseButton(
          variant='ghost',
          size='sm',
          :disabled='(quantities[o.id] ?? 0) >= maxQty(o)',
          @click='bump(o, 1)'
        )
          q-icon(name='add', size='16px')

    .restock__send(v-if='composedLines.length')
      span.restock__send-total {{ $t('marketplace.stockRestockPanel.totalLabel', { amount: formatAsset2Digits(composedTotal) }) }}
      BaseButton(variant='primary', size='sm', :loading='sending', @click='sendProposal')
        template(#icon-left)
          q-icon(name='send', size='16px')
        | {{ $t('marketplace.stockRestockPanel.offerToMemberButton') }}

  .restock__hint(v-if='!offers.length && !activeProposals.length && !offersLoading')
    BaseBadge(variant='neutral', size='sm') {{ $t('marketplace.stockRestockPanel.noStockPublished') }}
</template>

<style scoped lang="scss">
.restock {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
  padding-top: var(--p-3, 12px);
  border-top: 1px solid var(--p-line);

  &__title {
    display: flex;
    align-items: center;
    gap: var(--p-2, 8px);
    font-weight: 600;
    color: var(--p-ink);

    .q-icon {
      color: var(--p-primary);
    }
  }

  &__pending {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--p-2, 8px);

    &-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    &-label {
      font-size: var(--p-fs-meta, 12px);
      color: var(--p-warn);
      font-weight: 600;
    }

    &-items {
      font-size: var(--p-fs-body-sm, 13px);
      color: var(--p-ink);
      overflow-wrap: anywhere;
    }

    &-total {
      font-size: var(--p-fs-body-sm, 13px);
      color: var(--p-ink-2);
      font-variant-numeric: tabular-nums;
    }
  }

  &__offer {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--p-2, 8px);

    &-info {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
      flex: 1 1 auto;
    }

    &-name {
      font-size: var(--p-fs-body-sm, 13px);
      color: var(--p-ink);
      overflow-wrap: anywhere;
    }

    &-meta {
      font-size: var(--p-fs-meta, 12px);
      color: var(--p-ink-3);
      font-variant-numeric: tabular-nums;
    }

    &-qty {
      display: flex;
      align-items: center;
      gap: var(--p-1, 4px);
      flex: 0 0 auto;
    }

    &-count {
      min-width: 24px;
      text-align: center;
      font-variant-numeric: tabular-nums;
      color: var(--p-ink);
    }
  }

  &__send {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--p-2, 8px);

    &-total {
      font-weight: 600;
      color: var(--p-ink);
      font-variant-numeric: tabular-nums;
    }
  }

  &__hint {
    display: flex;
  }
}
</style>
