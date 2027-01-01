<template lang="pug">
.payment-provider-page
  PageHint(storage-key='chairman:payment-provider:banner-dismissed')
    | {{ $t('chairman.paymentProviderPage.intro') }}
    | {{ $t('chairman.paymentProviderPage.hint') }}

  BaseCard
    PaymentProviderForm(
      :loading='saving'
      @submit='onSubmit'
      @success='onSuccess'
      @error='onError'
    )
</template>

<script lang="ts" setup>
import { ref, onMounted } from 'vue';
import { BaseCard, PageHint } from '@coopenomics/ui-kit';
import { useSystemStore } from 'src/entities/System/model';
import { PaymentProviderForm } from 'app/extensions/chairman/features/PaymentProvider';

const saving = ref(false);
const systemStore = useSystemStore();

// realtime: нет источника на странице — сведения о кооперативе живут по ленте для всего приложения (registerSystemInfoLive), здесь только форма правки.
onMounted(async () => {
  if (!systemStore.info) {
    await systemStore.loadSystemInfo();
  }
});

const onSubmit = () => {
  saving.value = true;
};

const onSuccess = () => {
  saving.value = false;
};

const onError = (error: Error) => {
  saving.value = false;
  console.error('Ошибка сохранения провайдера платежей:', error);
};
</script>

<style scoped lang="scss">
.payment-provider-page {
  width: 100%;
  max-width: 880px;
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
  padding: var(--p-6, 24px);
  @media (max-width: 768px) {
    padding: var(--p-4, 16px);
  }
}
</style>
