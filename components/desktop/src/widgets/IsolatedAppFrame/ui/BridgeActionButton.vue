<template lang="pug">
//- Кнопка действия страницы приложения в шапке стола (487-39). Подпись и
//- значок задаёт приложение через мост, нажатие стол передаёт рамке.
//- Кнопка с меню (фильтр по состоянию, 487-46) открывает пункты меню, нажатие
//- пункта стол передаёт рамке с именем пункта: так кнопки шапки «Стола
//- заказов» с меню остаются в шапке стола и после выноса в каталог.
BaseButton(
  :variant='action.variant',
  size='sm',
  :disabled='action.disabled',
  :loading='action.loading',
  @click='action.menu ? undefined : onPress(action.id)'
)
  template(v-if='action.icon', #icon-left)
    q-icon(:name='action.icon', size='18px')
  | {{ action.label }}
  BaseBadge.q-ml-sm(v-if='action.badge', variant='info') {{ action.badge }}

  template(v-if='action.menu', #menu)
    q-menu(anchor='bottom right', self='top right')
      q-list.bridge-action-menu(dense)
        template(v-for='item in action.menu', :key='item.id')
          q-item(clickable, @click='onPress(action.id, item.id)')
            q-item-section(v-if='item.checked !== null || item.icon', avatar)
              q-icon(
                :name='menuIcon(item)',
                :color='item.checked ? "primary" : undefined',
                size='18px'
              )
            q-item-section {{ item.label }}
          q-separator(v-if='item.separator')
</template>

<script setup lang="ts">
import { BaseBadge, BaseButton } from '@coopenomics/ui-kit';
import type { BridgeAction, BridgeActionMenuItem } from '../model/bridge';

defineProps<{
  action: BridgeAction;
  onPress: (id: string, item?: string) => void;
}>();

/** Пункт с флажком показывает галочку, простой пункт — свой значок. */
function menuIcon(item: BridgeActionMenuItem): string {
  if (item.checked === null) return item.icon ?? '';
  return item.checked ? 'check_box' : 'check_box_outline_blank';
}
</script>

<style scoped lang="scss">
.bridge-action-menu {
  min-width: 260px;
}
</style>
