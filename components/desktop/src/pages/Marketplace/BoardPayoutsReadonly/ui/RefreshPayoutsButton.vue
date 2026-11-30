<template lang="pug">
//- Иконка идёт слотом #icon-left: в шапке на узком экране канон скрывает
//- .base-btn__label вместе со всем его содержимым.
BaseButton(
  variant='ghost',
  size='sm',
  :loading='props.loading',
  :aria-label='$t("marketplace.refreshPayoutsButton.ariaLabel")',
  @click='props.onClick?.()'
)
  template(#icon-left)
    q-icon(name='refresh', size='18px')
  | {{ $t('marketplace.refreshPayoutsButton.label') }}
</template>

<script setup lang="ts">
import { BaseButton } from '@coopenomics/ui-kit';

const props = defineProps<{
  /** Header-action рендерится через useHeaderActions — emit оттуда не проходит, поэтому колбэк. */
  onClick?: () => void;
  loading?: boolean;
}>();
</script>
