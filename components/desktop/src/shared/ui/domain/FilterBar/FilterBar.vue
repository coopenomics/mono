<template lang="pug">
.filter-bar
  .filter-bar__row
    BaseInput.filter-bar__search.field-flush(
      v-if='!hideSearch',
      clearable,
      :model-value='searchLocal',
      :placeholder='searchPlaceholder ?? $t("common.action.search")',
      @update:model-value='onSearchInput',
      @clear='onSearchInput("")'
    )
      template(#prepend)
        q-icon.filter-bar__search-icon(name='search', size='18px')
    BaseSelect.filter-bar__filter.field-flush(
      v-for='f in filters',
      :key='f.key',
      clearable,
      :options='f.options ?? []',
      :model-value='modelValue?.[f.key] ?? null',
      :label='f.label',
      :placeholder='f.placeholder',
      @update:model-value='(val) => onFilterChange(f.key, val)'
    )
    .filter-bar__actions(v-if='!hideReset && hasActiveValues')
      BaseButton.filter-bar__reset(
        variant='ghost',
        size='sm',
        type='button',
        @click='resetAll'
      )
        template(#icon-left)
          q-icon(name='close', size='15px')
        | {{ $t('ui.filterBar.resetLabel') }}
  .filter-bar__chips(v-if='activeChips.length')
    BaseChip(
      v-for='chip in activeChips',
      :key='chip.key',
      variant='accent',
      size='sm'
    )
      span {{ chip.label }}
      button.filter-bar__chip-remove(
        type='button',
        :aria-label='$t(`ui.filterBar.resetFilterAriaText`, { filterLabel: chip.filterLabel })',
        @click='removeFilter(chip.key)'
      )
        q-icon(name='close', size='13px')
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { BaseButton, BaseChip, BaseInput, BaseSelect } from '@coopenomics/ui-kit';
import type { FilterBarProps, FilterValues } from './FilterBar.types';

const props = withDefaults(defineProps<FilterBarProps>(), {
  hideSearch: false,
  hideReset: false,
  searchDebounce: 300,
  filters: () => [],
});

const emit = defineEmits<{
  'update:search': [value: string];
  'update:modelValue': [value: FilterValues];
  reset: [];
}>();

const searchLocal = ref<string>(props.search ?? '');
let searchTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => props.search,
  (next) => {
    if (next !== searchLocal.value) {
      searchLocal.value = next ?? '';
    }
  },
);

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer);
});

function onSearchInput(value: string | number | null): void {
  const str = value == null ? '' : String(value);
  searchLocal.value = str;
  if (searchTimer) clearTimeout(searchTimer);
  // timing: debounce — поиск после паузы в наборе
  searchTimer = setTimeout(() => {
    emit('update:search', str);
  }, props.searchDebounce);
}

function onFilterChange(key: string, value: unknown): void {
  const next: FilterValues = { ...(props.modelValue ?? {}) };
  if (value == null || value === '') {
    delete next[key];
  } else {
    next[key] = value as string | number;
  }
  emit('update:modelValue', next);
}

function resetAll(): void {
  emit('update:modelValue', {});
  if (props.search) emit('update:search', '');
  searchLocal.value = '';
  emit('reset');
}

function removeFilter(key: string): void {
  const next: FilterValues = { ...(props.modelValue ?? {}) };
  delete next[key];
  emit('update:modelValue', next);
}

const hasActiveValues = computed((): boolean => {
  const m = props.modelValue ?? {};
  return Object.values(m).some((v) => v != null && v !== '');
});

interface ActiveChip {
  key: string;
  label: string;
  filterLabel: string;
}

const activeChips = computed<ActiveChip[]>(() => {
  const values = props.modelValue ?? {};
  const out: ActiveChip[] = [];
  for (const f of props.filters) {
    const v = values[f.key];
    if (v == null || v === '') continue;
    const opt = f.options?.find((o) => o.value === v);
    const label = opt ? `${f.label}: ${opt.label}` : `${f.label}: ${v}`;
    out.push({ key: f.key, label, filterLabel: f.label });
  }
  return out;
});
</script>

<style scoped>
.filter-bar {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
}

.filter-bar__row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2, 8px);
}

.filter-bar__search {
  flex: 1 1 220px;
  min-width: 180px;
}

.filter-bar__search-icon {
  color: var(--p-ink-3);
}

.filter-bar__filter {
  flex: 0 1 180px;
  min-width: 148px;
}

.filter-bar__actions {
  display: inline-flex;
  align-items: center;
  margin-left: auto;
}

.filter-bar__reset {
  color: var(--p-ink-2);
}

.filter-bar__chips {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2, 8px);
}

.filter-bar__chip-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  margin-left: var(--p-1, 4px);
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.78;
  cursor: pointer;
  border-radius: 50%;
  transition: opacity var(--p-dur-fast, 120ms) var(--p-ease-standard),
    background var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.filter-bar__chip-remove:hover {
  opacity: 1;
  background: var(--p-primary-soft);
}
</style>
