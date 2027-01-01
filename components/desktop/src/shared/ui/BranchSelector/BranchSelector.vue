<template lang="pug">
.branch-selector
  q-select(
    :label="$t('ui.branchSelector.label')"
    v-model="selectedBranch"
    :options="branches"
    option-value="braname"
    option-label="full_name"
    emit-value
    outlined
    dense
    no-error-icon
    color="primary"
    map-options
  )

    template(v-slot:option="scope")
      q-item(v-bind="scope.itemProps")
        q-item-section
          q-item-label.branch-selector__name {{ scope.opt.full_name }}
          q-item-label(caption) {{ scope.opt.fact_address }}

    template(v-slot:selected-item="scope")
      .branch-selector__selected
        q-icon.branch-selector__icon(name="home", size="18px")
        .branch-selector__text
          .branch-selector__name {{ scope.opt.full_name }}
          .branch-selector__address(v-if="scope.opt.fact_address") {{ scope.opt.fact_address }}
</template>

<script lang="ts" setup>
import { type IPublicBranch } from 'src/entities/Branch/model';

defineProps({
  branches: {
    type: Object as () => IPublicBranch[],
    required: true,
  },
})

const selectedBranch = defineModel<string>('selectedBranch', { default: '' })
</script>

<style scoped>
.branch-selector__selected {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  padding: 2px 0;
  min-width: 0;
}
.branch-selector__icon {
  color: var(--p-ink-2);
  flex: none;
}
.branch-selector__text {
  min-width: 0;
}
.branch-selector__name {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}
.branch-selector__address {
  font-size: var(--p-fs-meta, 12px);
  color: var(--p-ink-2);
  line-height: 1.35;
}
</style>
