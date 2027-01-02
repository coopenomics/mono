<template lang="pug">
//- Установленные приложения: встроенные расширения с установкой и приложения
//- каталога с действующей подпиской — одной сеткой, как на витрине.
.installed
  FilterBar(
    v-if='totalInstalled > 0',
    :search='searchQuery',
    :search-placeholder='$t("extensionStore.installed.searchPlaceholder")',
    :filters='filterDefinitions',
    :model-value='filterModel',
    @update:search='searchQuery = $event',
    @update:model-value='onFilterModelUpdate',
    @reset='resetFilters'
  )

  EmptyState(
    v-if='totalInstalled === 0 && catalog.loaded',
    :title="$t('extensionStore.installed.emptyTitle')",
    :body="$t('extensionStore.installed.emptyBody')"
  )
    template(#icon)
      q-icon(name='apps', size='28px')
    template(#action)
      BaseButton(variant='primary', size='sm', type='button', @click='openCatalog')
        | {{ $t('extensionStore.installed.openCatalog') }}

  EmptyState(
    v-else-if='hasAnyFilter && !filteredExtensions.length && !filteredApps.length',
    :title='$t("extensionStore.installed.emptyFilteredTitle")',
    :body='$t("extensionStore.installed.emptyFilteredBody")'
  )
    template(#icon)
      q-icon(name='search_off', size='24px')
    template(#action)
      BaseButton(variant='secondary', size='sm', type='button', @click='resetFilters')
        | {{ $t('extensionStore.installed.resetFilters') }}

  .catalog-grid(v-else)
    ExtensionCard(
      v-for='extension in filteredExtensions',
      :key='extension.name',
      :extension='extension'
    )
    CatalogAppCard(
      v-for='app in filteredApps',
      :key='app.packageId',
      :app='app'
    )
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useExtensionStore } from 'src/entities/Extension/model';
import { isLiveSubscription, useCatalogAppStore } from 'src/entities/CatalogApp';
import { useLiveReload } from 'src/shared/lib/realtime';
import { CatalogAppCard, ExtensionCard } from 'src/widgets/ExtensionCard';
import { FilterBar, type FilterDefinition, type FilterValues } from 'src/shared/ui/domain/FilterBar';
import { BaseButton, EmptyState } from '@coopenomics/ui-kit';
import { t } from 'src/shared/i18n';

type InstalledStatusFilter = 'enabled' | 'disabled';

const router = useRouter();
const extStore = useExtensionStore();
const catalog = useCatalogAppStore();

const searchQuery = ref('');
const statusFilter = ref<InstalledStatusFilter | null>(null);

// Фильтруем только установленные И доступные расширения (исключаем "в разработке")
const installedExtensions = computed(() =>
  extStore.extensions.filter((ext) => ext.is_installed && ext.is_available),
);

const installedApps = computed(() =>
  catalog.apps.filter((app) => isLiveSubscription(app.subscription)),
);

const totalInstalled = computed(
  () => installedExtensions.value.length + installedApps.value.length,
);

const filterDefinitions = computed<FilterDefinition[]>(() => [
  {
    key: 'status',
    label: t('extensionStore.installed.statusFilterLabel'),
    options: [
      { label: t('extensionStore.installed.statusEnabled'), value: 'enabled' },
      { label: t('extensionStore.installed.statusDisabled'), value: 'disabled' },
    ],
  },
]);

const filterModel = computed<FilterValues>(() =>
  statusFilter.value ? { status: statusFilter.value } : {},
);

const hasAnyFilter = computed(
  () => searchQuery.value.trim().length > 0 || statusFilter.value !== null,
);

function matchesQuery(title: string | null | undefined, description: string | null | undefined): boolean {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return true;
  return (title ?? '').toLowerCase().includes(q) || (description ?? '').toLowerCase().includes(q);
}

function matchesStatus(enabled: boolean): boolean {
  if (!statusFilter.value) return true;
  return statusFilter.value === 'enabled' ? enabled : !enabled;
}

const filteredExtensions = computed(() =>
  installedExtensions.value.filter(
    (ext) => matchesStatus(Boolean(ext.enabled)) && matchesQuery(ext.title || ext.name, ext.description),
  ),
);

const filteredApps = computed(() =>
  installedApps.value.filter(
    (app) => matchesStatus(app.enabled) && matchesQuery(app.title, app.description),
  ),
);

function onFilterModelUpdate(next: FilterValues): void {
  const val = next.status;
  statusFilter.value = val === 'enabled' || val === 'disabled' ? val : null;
}

function resetFilters(): void {
  searchQuery.value = '';
  statusFilter.value = null;
}

function openCatalog(): void {
  void router.push({ name: 'extstore-showcase' });
}

// Каталог живёт по ленте изменений: установка, удаление и включение
// расширений (таблица узла extensions) поступают сигналом.
useLiveReload([{ code: 'core', table: 'extensions' }], () => extStore.loadExtensions({ is_installed: true }));

onMounted(async () => {
  extStore.loadExtensions({ is_installed: true });
  await catalog.load();
});
</script>

<style scoped lang="scss">
.installed {
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
}

.catalog-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: var(--p-4, 16px);
}
</style>
