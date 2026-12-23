<template lang="pug">
.documents-toolbar
  //- Компактный поповер фильтров: вид выдачи (пакеты/документы), период подписи и тип документа.
  BaseButton(
    variant='ghost',
    size='sm',
    :aria-label='$t("cooperative.listOfDocumentsWidget.filtersButtonLabel")'
  )
    template(#icon-left)
      q-icon(name='filter_list', size='16px')
    | {{ $t('cooperative.listOfDocumentsWidget.filtersButtonLabel') }}
    BaseBadge.q-ml-xs(v-if='activeFiltersCount > 0', variant='info') {{ activeFiltersCount }}
    template(#icon-right)
      q-icon(name='arrow_drop_down', size='18px')
    template(#menu)
      q-menu(anchor='bottom right', self='top right')
        .documents-filter-popover(@click.stop)
          .documents-filter-popover__section
            .documents-filter-popover__label {{ $t('cooperative.listOfDocumentsWidget.viewSectionLabel') }}
            BaseSegmented.documents-filter-popover__view(
              :model-value='documentStore.listOptions.view',
              :options='viewOptions',
              :aria-label='$t("cooperative.listOfDocumentsWidget.viewAriaLabel")',
              @update:model-value='setView'
            )

          .documents-filter-popover__section
            .documents-filter-popover__label {{ $t('cooperative.listOfDocumentsWidget.periodSectionLabel') }}
            .documents-filter-popover__dates
              BaseInput(
                type='date',
                :label='$t("cooperative.listOfDocumentsWidget.signedFromLabel")',
                :model-value='documentStore.listOptions.signed_from',
                clearable,
                @update:model-value='(value) => applyOptions({ signed_from: value ? String(value) : null })'
              )
              BaseInput(
                type='date',
                :label='$t("cooperative.listOfDocumentsWidget.signedToLabel")',
                :model-value='signedToDateValue',
                clearable,
                @update:model-value='(value) => applyOptions({ signed_to: value ? endOfDay(String(value)) : null })'
              )

          .documents-filter-popover__section
            BaseSelect(
              :label='$t("cooperative.listOfDocumentsWidget.typeLabel")',
              :placeholder='$t("cooperative.listOfDocumentsWidget.typeAll")',
              stack-label,
              :popup-content-style='{ width: "min(520px, 90vw)" }',
              :options='typeOptions',
              :model-value='documentStore.listOptions.registry_ids[0] ?? null',
              searchable,
              clearable,
              @update:model-value='(value) => applyOptions({ registry_ids: value == null ? [] : [Number(value)] })'
            )

          .documents-filter-popover__foot(v-if='activeFiltersCount > 0')
            BaseButton(
              variant='ghost',
              size='sm',
              v-close-popup,
              @click='resetFilters'
            ) {{ $t('cooperative.listOfDocumentsWidget.resetFiltersLabel') }}

  //- Компактный поповер сортировки по дате подписи.
  BaseButton(
    variant='ghost',
    size='sm',
    :aria-label='$t("cooperative.listOfDocumentsWidget.sortButtonLabel")'
  )
    template(#icon-left)
      q-icon(name='swap_vert', size='16px')
    | {{ activeSortLabel }}
    template(#icon-right)
      q-icon(name='arrow_drop_down', size='18px')
    template(#menu)
      q-menu(anchor='bottom right', self='top right')
        q-list.documents-sort-menu(dense)
          q-item(
            v-for='opt in sortOptions',
            :key='opt.value',
            clickable,
            v-close-popup,
            :active='documentStore.listOptions.sortOrder === opt.value',
            @click='setSortOrder(opt.value)'
          )
            q-item-section(avatar)
              q-icon(
                :name='documentStore.listOptions.sortOrder === opt.value ? "check" : ""',
                color='primary',
                size='16px'
              )
            q-item-section {{ opt.label }}
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Registry } from '@coopenomics/docs-templates';
import { Zeus } from '@coopenomics/sdk';
import { BaseBadge, BaseButton, BaseInput, BaseSegmented, BaseSelect } from '@coopenomics/ui-kit';
import { DocumentModel } from 'src/entities/Document';
import type { IDocumentListOptions } from 'src/entities/Document/model/store';
import { FailAlert } from 'src/shared/api';
import { t } from 'src/shared/i18n';

const props = withDefaults(
  defineProps<{
    username: string;
    filter?: Record<string, any>;
  }>(),
  {
    filter: () => ({}),
  },
);

const documentStore = DocumentModel.useDocumentStore();

const viewOptions = computed(() => [
  { value: Zeus.DocumentsView.PACKAGE, label: t('cooperative.listOfDocumentsWidget.viewPackage') },
  { value: Zeus.DocumentsView.FLAT, label: t('cooperative.listOfDocumentsWidget.viewFlat') },
]);

const sortOptions = computed<Array<{ value: 'DESC' | 'ASC'; label: string }>>(() => [
  { value: 'DESC', label: t('cooperative.listOfDocumentsWidget.sortNewestFirst') },
  { value: 'ASC', label: t('cooperative.listOfDocumentsWidget.sortOldestFirst') },
]);

const activeSortLabel = computed(() =>
  // enum-literal: направление сортировки GraphQL ('ASC' | 'DESC')
  documentStore.listOptions.sortOrder === 'ASC'
    ? t('cooperative.listOfDocumentsWidget.sortOldestFirst')
    : t('cooperative.listOfDocumentsWidget.sortNewestFirst'),
);

const typeOptions = computed(() =>
  Object.values(Registry as Record<string, { registry_id?: number; title?: string }>)
    .filter((entry) => typeof entry?.registry_id === 'number' && !!entry.title)
    .map((entry) => ({ value: entry.registry_id as number, label: entry.title as string }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ru')),
);

const signedToDateValue = computed(() => {
  const raw = documentStore.listOptions.signed_to;
  if (!raw) return null;
  return raw.includes('T') ? raw.split('T')[0] : raw;
});

const activeFiltersCount = computed(() => {
  const opts = documentStore.listOptions;
  let count = 0;
  if (opts.view !== Zeus.DocumentsView.PACKAGE) count += 1;
  if (opts.signed_from) count += 1;
  if (opts.signed_to) count += 1;
  if (opts.registry_ids.length > 0) count += 1;
  return count;
});

function endOfDay(date: string): string {
  return `${date}T23:59:59`;
}

async function applyOptions(options: Partial<IDocumentListOptions>): Promise<void> {
  if (!props.username) return;
  try {
    await documentStore.setListOptions(options, props.username, props.filter);
  } catch (e) {
    FailAlert(e);
  }
}

function setView(view: string | number): void {
  void applyOptions({ view: view as IDocumentListOptions['view'] });
}

function setSortOrder(order: 'DESC' | 'ASC'): void {
  if (documentStore.listOptions.sortOrder === order) return;
  void applyOptions({ sortOrder: order });
}

function resetFilters(): void {
  void applyOptions({
    view: Zeus.DocumentsView.PACKAGE,
    signed_from: null,
    signed_to: null,
    registry_ids: [],
  });
}
</script>

<style lang="scss" scoped>
.documents-toolbar {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1, 4px);
}

.documents-filter-popover {
  width: min(360px, 92vw);
  padding: var(--p-4, 16px);
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
}

.documents-filter-popover__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
}

.documents-filter-popover__label {
  font-size: var(--p-fs-meta, 12px);
  font-weight: 500;
  color: var(--p-ink-2);
}

.documents-filter-popover__view {
  width: 100%;
  display: flex;
}

.documents-filter-popover__view :deep(button) {
  flex: 1 1 0;
  justify-content: center;
}

.documents-filter-popover__dates {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--p-2, 8px);
}

.documents-filter-popover__foot {
  display: flex;
  justify-content: flex-end;
  padding-top: var(--p-1, 4px);
  border-top: 1px solid var(--p-line);
}

.documents-sort-menu {
  min-width: 200px;
}
</style>
