<template lang="pug">
//- Единое окно управления реквизитами пайщика для всех приложений каталога
//- (команда моста `managePaymentMethods`, решение владельца 21.12.2026).
BaseDialog(
  v-model='open',
  :title='$t("isolatedApp.paymentMethods.title")',
  size='md'
)
  PaymentMethodsCard(v-if='open && username', :username='username', compact, dialog)
  template(#footer)
    BaseButton(variant='ghost', @click='open = false') {{ $t('common.action.close') }}
    AddPaymentButton(v-if='username', :username='username')
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { PaymentMethodsCard } from 'src/widgets/User/PaymentMethods';
import { AddPaymentButton } from 'src/features/PaymentMethod/AddPaymentMethod';

const props = defineProps<{
  modelValue: boolean;
  username: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});
</script>
