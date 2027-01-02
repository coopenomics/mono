<template lang="pug">
//- Каталог один: встроенные расширения и приложения из каталога лежат в
//- одной сетке одинаковыми карточками. Сверху — единая панель поиска и
//- фильтрации (FilterBar), как в эталонах витрин приложений.
.showcase
  FilterBar(
    :search='searchQuery',
    :search-placeholder='$t("extensionStore.showcase.searchPlaceholder")',
    :filters='filterDefinitions',
    :model-value='filterModel',
    @update:search='searchQuery = $event',
    @update:model-value='onFilterModelUpdate',
    @reset='resetFilters'
  )

  BaseBanner(v-if='catalog.error', variant='neg')
    | {{ $t('extensionStore.showcase.loadFailed') }}: {{ catalog.error }}
    template(#action)
      BaseButton(variant='secondary', size='sm', type='button', @click='catalog.load()') {{ $t('common.action.retry') }}

  EmptyState(
    v-if='!showSkeletons && !filteredBuiltins.length && !filteredCatalogApps.length && hasAnyFilter',
    :title='$t("extensionStore.showcase.emptyFilteredTitle")',
    :body='$t("extensionStore.showcase.emptyFilteredBody")'
  )
    template(#icon)
      q-icon(name='search_off', size='24px')
    template(#action)
      BaseButton(variant='secondary', size='sm', type='button', @click='resetFilters')
        | {{ $t('extensionStore.showcase.resetFilters') }}

  .catalog-grid(v-else)
    ExtensionCard(
      v-for='extension in filteredBuiltins',
      :key='extension.name',
      :extension='extension'
    )
    template(v-if='showSkeletons')
      article.catalog-skel(v-for='n in 2', :key='"skel-" + n')
        .skel.catalog-skel__tile
        .skel.skel--title.catalog-skel__title
        .skel.skel--text.catalog-skel__line
        .skel.skel--text.catalog-skel__line--short
    CatalogAppCard(
      v-for='app in filteredCatalogApps',
      :key='app.packageId',
      :app='app'
    )
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { useExtensionStore } from 'src/entities/Extension/model';
import type { IExtension } from 'src/entities/Extension/model/types';
import { isLiveSubscription, useCatalogAppStore, type CatalogApp } from 'src/entities/CatalogApp';
import { useLiveReload } from 'src/shared/lib/realtime';
import { CatalogAppCard, ExtensionCard } from 'src/widgets/ExtensionCard';
import { FilterBar, type FilterDefinition, type FilterValues } from 'src/shared/ui/domain/FilterBar';
import { BaseBanner, BaseButton, EmptyState } from '@coopenomics/ui-kit';
import { t } from 'src/shared/i18n';

type StatusFilter = 'installed' | 'available' | 'disabled';

const extStore = useExtensionStore();
const catalog = useCatalogAppStore();

const searchQuery = ref('');
const statusFilter = ref<StatusFilter | null>(null);

const filterDefinitions = computed<FilterDefinition[]>(() => [
  {
    key: 'status',
    label: t('extensionStore.showcase.statusFilterLabel'),
    options: [
      { label: t('extensionStore.showcase.statusInstalled'), value: 'installed' },
      { label: t('extensionStore.showcase.statusAvailable'), value: 'available' },
      { label: t('extensionStore.showcase.statusDisabled'), value: 'disabled' },
    ],
  },
]);

const filterModel = computed<FilterValues>(() =>
  statusFilter.value ? { status: statusFilter.value } : {},
);

const hasAnyFilter = computed(
  () => searchQuery.value.trim().length > 0 || statusFilter.value !== null,
);

const showSkeletons = computed(
  () => catalog.loading && !catalog.loaded && !hasAnyFilter.value,
);

function matchesQuery(title: string | null | undefined, description: string | null | undefined): boolean {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return true;
  return (title ?? '').toLowerCase().includes(q) || (description ?? '').toLowerCase().includes(q);
}

function matchesExtensionStatus(ext: IExtension): boolean {
  if (!statusFilter.value) return true;
  if (statusFilter.value === 'installed') return Boolean(ext.is_installed && ext.enabled);
  if (statusFilter.value === 'disabled') return Boolean(ext.is_installed && !ext.enabled);
  return Boolean(ext.is_available && !ext.is_installed);
}

function matchesCatalogAppStatus(app: CatalogApp): boolean {
  if (!statusFilter.value) return true;
  const live = isLiveSubscription(app.subscription);
  if (statusFilter.value === 'installed') return live && app.enabled;
  if (statusFilter.value === 'disabled') return live && !app.enabled;
  return !live;
}

const filteredBuiltins = computed(() =>
  extStore.extensions.filter(
    (ext) => matchesExtensionStatus(ext) && matchesQuery(ext.title || ext.name, ext.description),
  ),
);

const filteredCatalogApps = computed(() =>
  catalog.apps.filter(
    (app) => matchesCatalogAppStatus(app) && matchesQuery(app.title, app.description),
  ),
);

function onFilterModelUpdate(next: FilterValues): void {
  const val = next.status;
  statusFilter.value =
    val === 'installed' || val === 'available' || val === 'disabled' ? val : null;
}

function resetFilters(): void {
  searchQuery.value = '';
  statusFilter.value = null;
}

// Каталог живёт по ленте изменений: установка, удаление и включение
// расширений (таблица узла extensions) поступают сигналом. Подписки на
// приложения каталога ведёт провайдер — их перечитывает действие.
useLiveReload([{ code: 'core', table: 'extensions' }], () => extStore.loadExtensions());

onMounted(async () => {
  extStore.loadExtensions();
  await catalog.load();
});
</script>

<style scoped lang="scss">
.showcase {
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
}

.catalog-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: var(--p-4, 16px);
}

// Заготовка карточки каталога, пока провайдер отдаёт цены.
.catalog-skel {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
  min-height: 224px;
  padding: var(--p-5, 20px);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-lg, 14px);
}

.catalog-skel__tile {
  width: 44px;
  height: 44px;
  border-radius: var(--p-r-md, 12px);
}

.catalog-skel__title {
  width: 58%;
}

.catalog-skel__line {
  width: 92%;
}

.catalog-skel__line--short {
  width: 64%;
}
</style>
