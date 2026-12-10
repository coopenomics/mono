<template lang="pug">
div
  .filter-btn-wrap
    BaseButton(
      variant='secondary',
      size='sm',
      :style='style',
      @click='handleClick'
    )
      template(#icon-left)
        q-icon(name='filter_list', size='18px')
      | {{ $t('capital.filterDialogWithButton.title') }}
    q-badge(
      v-if='hasActiveFilters',
      color='red',
      floating,
      rounded
    )

  //- Диалог фильтров
  FilterDialog(
    ref='filterDialogRef'
    :scope='scope'
    :coopname='coopname'
    :project-hash='projectHash'
  )
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { BaseButton } from '@coopenomics/ui-kit';
import { FilterDialog } from 'app/extensions/capital/features/FilterDialog';
import {
  useListPreferences,
  type CapitalListScope,
} from 'app/extensions/capital/shared/lib/listPreferences';


const props = withDefaults(
  defineProps<{
    /** Какому списку принадлежат фильтры */
    scope?: CapitalListScope;
    coopname?: string;
    projectHash?: string;
    // Props для стилизации из header
    stretch?: boolean;
    style?: Record<string, any>;
  }>(),
  {
    scope: 'projects',
  },
);

const { hasActiveFilters } = useListPreferences(props.scope);

const filterDialogRef = ref<{ openDialog: () => void } | null>(null);

const handleClick = () => {
  filterDialogRef.value?.openDialog();
};
</script>

<style scoped>
.filter-btn-wrap {
  position: relative;
  display: inline-flex;
}
</style>
