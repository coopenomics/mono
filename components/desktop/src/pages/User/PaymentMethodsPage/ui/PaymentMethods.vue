<template lang="pug">
q-page.payment-methods-page
  PageHint(storage-key='user:payment-methods:banner-dismissed')
    | {{ $t('user.paymentMethods.pageHint') }}

  PaymentMethodsCard(:username='username', compact)

//- Действие страницы — кнопка добавления реквизитов — через canon Teleport
//- в слот-host шапки.
Teleport(to='#header-actions-host', defer)
  AddPaymentButton(:username='username')
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { PageHint } from '@coopenomics/ui-kit';
import { PaymentMethodsCard } from 'src/widgets/User/PaymentMethods';
import { AddPaymentButton } from 'src/features/PaymentMethod/AddPaymentMethod';
import { useSessionStore } from 'src/entities/Session';

const session = useSessionStore();
const username = computed(() => session.username);
</script>

<style lang="scss" scoped>
.payment-methods-page {
  width: 100%;
  max-width: 880px;
  padding: var(--p-6, 24px);
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
}

@media (max-width: 768px) {
  .payment-methods-page {
    padding: var(--p-4, 16px);
  }
}
</style>
