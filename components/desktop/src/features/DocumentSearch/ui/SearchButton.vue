<template lang="pug">
BaseButton(
  v-if='isSearchEnabled'
  variant='ghost'
  size='sm'
  icon-only
  :aria-label='$t("documentSearch.searchButton.tooltip")'
  @click='showSearch = true'
)
  template(#icon-left)
    q-icon(name='search' size='18px')
  q-tooltip {{ $t('documentSearch.searchButton.tooltip') }}

DocumentSearchDialog(v-model='showSearch')
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { BaseButton } from '@coopenomics/ui-kit'
import { useSystemStore } from 'src/entities/System/model'
import DocumentSearchDialog from './DocumentSearchDialog.vue'

const system = useSystemStore()
const showSearch = ref(false)

const isSearchEnabled = computed(() => {
  return (system.info as any)?.features?.search === true
})
</script>
