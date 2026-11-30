<template lang="pug">
DetailsDrawer(
  :model-value='isOpen',
  :width='560',
  :title='$t("marketplace.supplierDetailOverlay.title")',
  @update:model-value='(v) => !v && overlay.close()'
)
  .supplier-detail(v-if='supplier')
    IdentityCell(
      :account-name='supplier.member_account',
      :full-name='fullName'
    )

    .supplier-detail__status
      BaseBadge(:variant='SUPPLIER_STATUS_VARIANT[supplier.status] || "neutral"')
        | {{ SUPPLIER_STATUS_LABEL[supplier.status] || supplier.status }}

    DataRow(:label='$t("marketplace.supplierDetailOverlay.modelLabel")', :value='SUPPLIER_MODEL_LABEL[supplier.model] || supplier.model')
    DataRow(:label='$t("marketplace.supplierDetailOverlay.contractLabel")', :value='contractLabel')
    DataRow(
      v-if='supplier.contract_date',
      :label='$t("marketplace.supplierDetailOverlay.contractDateLabel")',
      :value='supplier.contract_date'
    )
    DataRow(:label='$t("marketplace.supplierDetailOverlay.accountLabel")', :value='supplier.member_account', copyable, mono)

    //- Страница поставщика: рассказ о себе, его предложения и отзывы заказчиков
    .supplier-detail__actions
      BaseButton(variant='secondary', size='sm', @click='openProfile')
        | {{ $t('marketplace.supplierDetailOverlay.openProfileButton') }}

    //- Решение председателя по заявке — здесь же, не возвращаясь в реестр
    .supplier-detail__actions(v-if='canModerate')
      BaseButton(
        variant='primary',
        :loading='acting',
        @click='emit("approve", supplier)'
      ) {{ $t('marketplace.supplierDetailOverlay.approveButton') }}
      BaseButton(
        variant='ghost',
        :disabled='acting',
        @click='emit("reject", supplier)'
      ) {{ $t('marketplace.supplierDetailOverlay.rejectButton') }}

    //- Действие договора: председатель приостанавливает и возобновляет допуск
    //- поставщика к работе (решение владельца 19.11.2026).
    .supplier-detail__actions(v-if='canSuspend')
      BaseButton(
        variant='danger',
        :loading='acting',
        @click='emit("suspend", supplier)'
      ) {{ $t('marketplace.supplierDetailOverlay.suspendButton') }}
    .supplier-detail__actions(v-if='canResume')
      BaseButton(
        variant='primary',
        :loading='acting',
        @click='emit("resume", supplier)'
      ) {{ $t('marketplace.supplierDetailOverlay.resumeButton') }}
</template>

<script setup lang="ts">
import { Zeus } from '@coopenomics/sdk';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQueryOverlay } from 'src/shared/lib/navigation';
import { DetailsDrawer, DataRow, IdentityCell } from 'src/shared/ui/domain';
import { BaseBadge, BaseButton } from '@coopenomics/ui-kit';
import type { MarketplaceSupplierView } from '../api';
import {
  SUPPLIER_MODEL_LABEL,
  SUPPLIER_STATUS_LABEL,
  SUPPLIER_STATUS_VARIANT,
} from '../types';

/**
 * Карточка поставщика — оверлеем поверх реестра (`?supplier=<account>`).
 *
 * Отдельной страницы у поставщика нет и заводить её не требуется: карточка
 * читается из уже загруженного реестра, а решение по заявке принимается прямо
 * здесь. Ключ — имя аккаунта пайщика: оно устойчиво и делает ссылку
 * осмысленной, в отличие от внутреннего идентификатора строки.
 */
const props = defineProps<{
  items: MarketplaceSupplierView[];
  /** Председатель может одобрить или отклонить заявку */
  canModerate?: boolean;
  /** Идёт решение по этому поставщику */
  acting?: boolean;
  /** Имя пайщика по аккаунту — реестр уже подгрузил его для строк */
  nameByAccount?: Record<string, string>;
}>();

const emit = defineEmits<{
  approve: [supplier: MarketplaceSupplierView];
  reject: [supplier: MarketplaceSupplierView];
  suspend: [supplier: MarketplaceSupplierView];
  resume: [supplier: MarketplaceSupplierView];
}>();

const overlay = useQueryOverlay('supplier');
const route = useRoute();
const router = useRouter();

function openProfile(): void {
  if (!supplier.value) return;
  void router.push({
    name: 'marketplace-admin-supplier-profile',
    params: { coopname: String(route.params.coopname ?? ''), account: supplier.value.member_account },
  });
}

const supplier = computed<MarketplaceSupplierView | null>(() => {
  const account = overlay.value.value;
  if (!account) return null;
  return props.items.find((s) => s.member_account === account) ?? null;
});

const isOpen = computed(() => overlay.isOpen.value && !!supplier.value);

const fullName = computed(() =>
  supplier.value ? props.nameByAccount?.[supplier.value.member_account] ?? '' : '',
);

const contractLabel = computed(() => {
  const s = supplier.value;
  if (!s?.contract_number) return '—';
  return `№ ${s.contract_number}`;
});

const canModerate = computed(
  () => !!props.canModerate && supplier.value?.status === Zeus.MarketplaceSupplierStatus.PENDING,
);

// GraphQL отдаёт статус именем перечисления (APPROVED, SUSPENDED).
const canSuspend = computed(() => !!props.canModerate && supplier.value?.status === Zeus.MarketplaceSupplierStatus.APPROVED);
const canResume = computed(() => !!props.canModerate && supplier.value?.status === Zeus.MarketplaceSupplierStatus.SUSPENDED);
</script>

<style lang="scss" scoped>
.supplier-detail {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);

  &__status {
    display: flex;
  }

  &__actions {
    display: flex;
    gap: var(--p-2);
    margin-top: var(--p-2);
  }
}
</style>
