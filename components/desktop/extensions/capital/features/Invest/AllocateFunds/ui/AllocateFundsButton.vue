<template lang="pug">
span
  BaseButton(
    variant='primary',
    size='sm',
    @click='open = true'
  )
    template(#icon-left)
      q-icon(name='savings', size='18px')
    | {{ $t('capital.allocateFundsButton.label') }}

  AllocateFundsDialog(
    v-model='open',
    :options='allocationTargets',
    :available='freePool',
    @allocated='onAllocated'
  )
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { BaseButton } from '@coopenomics/ui-kit';
import type { BaseSelectOption } from '@coopenomics/ui-kit';
import { useProjectStore } from 'app/extensions/capital/entities/Project/model';
import { reloadProgramFunds } from '../../reloadProgramFunds';
import { useConfigStore } from 'app/extensions/capital/entities/Config/model';
import AllocateFundsDialog from './AllocateFundsDialog.vue';

const projectStore = useProjectStore();
const configStore = useConfigStore();

const open = ref(false);

function assetToNumber(asset?: string | null): number {
  if (!asset) return 0;
  const numeric = Number.parseFloat(String(asset).split(' ')[0] ?? '');
  return Number.isNaN(numeric) ? 0 : numeric;
}

const freePool = computed(() =>
  assetToNumber(configStore.state?.global_available_invest_pool),
);

// Финансируем проекты через их компоненты, поэтому целями аллокации выступают
// только компоненты — сами проекты в список не попадают.
const allocationTargets = computed<BaseSelectOption[]>(() =>
  (projectStore.projects.items ?? []).flatMap((project) =>
    (project.components ?? []).map((component: any) => ({
      value: component.project_hash,
      label: `${project.title ?? ''} · ${component.title ?? ''}`,
    })),
  ),
);

// Суммы перечитываются сразу после ответа мутации (reloadProgramFunds).
const onAllocated = reloadProgramFunds;
</script>
