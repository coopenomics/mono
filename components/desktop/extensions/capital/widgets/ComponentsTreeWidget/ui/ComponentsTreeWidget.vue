<template lang="pug">
.components-tree-widget
  // Плоскость списка — та же (page-shell + surface), что у задач/артефактов:
  // скелетон, лента или пустое состояние
  .page-surface.list-surface
    // Скелетон первичной загрузки (догрузка страниц идёт молча)
    .components-skeleton(v-if='isInitialLoading')
      .skel(v-for='i in 8', :key='i')

    .components-scroll-area(v-else-if='components.items.length', ref='scrollAreaRef')
      // Список — плоские строки компонентов; таблица здесь не нужна:
      // строка одна на всех уровнях дерева, а под ней раскрывается контент
      // переменной высоты (задачи компонента)
      template(v-for='component in components.items', :key='component.project_hash')
        ComponentListRow.component-row--root(
          :component='component',
          :expanded='expanded[component.project_hash]',
          :is-private='component.origin === "local"',
          show-parent,
          @toggle='emit("toggleExpand", component.project_hash)',
          @open='emit("openComponent", component.project_hash)',
          @open-parent='emit("openParent", component.parent_hash || "")'
        )
        .component-row__nested(v-if='expanded[component.project_hash]')
          slot(name='component-content', :component='component')

      // Сентинел догрузки: попал в вид — тянем следующую страницу
      .components-sentinel(v-if='hasMorePages', ref='sentinelRef')
        q-spinner(v-if='loading', size='18px', color='primary')

    // Пустое состояние — канон EmptyState по центру экрана
    .empty-fill(v-else)
      EmptyState(:title='emptyTitle', :body='emptyBody')
        template(#icon)
          q-icon(:name='hasFiltersApplied ? "search_off" : "account_tree"')
</template>

<script lang="ts" setup>
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import { useLiveReload, liveWindow, type LiveWindow } from 'src/shared/lib/realtime';
import { CAPITAL_LIVE_TABLES } from 'app/extensions/capital/shared/lib/live';
import { useSystemStore } from 'src/entities/System/model';
import { FailAlert } from 'src/shared/api';
import { EmptyState } from '@coopenomics/ui-kit';
import { useProjectStore } from 'app/extensions/capital/entities/Project/model';
import type { IGetProjectsInput } from 'app/extensions/capital/entities/Project/model';
import { ComponentListRow } from 'app/extensions/capital/widgets/ComponentsListWidget';
import { t } from '../../../i18n';

type IProjectsFilter = NonNullable<IGetProjectsInput['filter']>;

// Память списка между заходами: скролл и ключ фильтра. Данные ленты — в
// projectStore.components; возврат «назад» с компонента восстанавливает
// позицию и пагинацию без перезагрузки. См. тот же приём в ProjectsListWidget.
const listMemory = { filterKey: '', scrollTop: 0 };

const PAGE_SIZE = 25;

const props = defineProps<{
  coopname?: string;
  expanded: Record<string, boolean>;
  /** Фильтр по статусам компонентов */
  statuses?: string[];
  /** Фильтр по приоритетам компонентов */
  priorities?: string[];
  /** Показывать только компоненты указанного мастера */
  master?: string;
  /** blockchain | local | any — по умолчанию backend режет blockchain */
  origin?: string;
  sortBy?: string;
  sortOrder?: 'ASC' | 'DESC';
}>();

const emit = defineEmits<{
  toggleExpand: [componentHash: string];
  openComponent: [componentHash: string];
  openParent: [parentHash: string];
  dataLoaded: [componentHashes: string[]];
}>();

const { info } = useSystemStore();
const projectStore = useProjectStore();

const loading = ref(false);
const nextPage = ref(1);
const lastPage = ref(1);
const sentinelRef = ref<HTMLElement | null>(null);
const scrollAreaRef = ref<HTMLElement | null>(null);

const filterKey = computed(() =>
  JSON.stringify([
    props.coopname,
    props.statuses,
    props.priorities,
    props.master,
    props.origin,
    props.sortBy,
    props.sortOrder,
  ]),
);
let observer: IntersectionObserver | null = null;

const components = computed(() => projectStore.components);

const hasFiltersApplied = computed(
  () => (props.statuses?.length ?? 0) > 0 || (props.priorities?.length ?? 0) > 0 || !!props.master,
);

const isInitialLoading = computed(
  () => loading.value && components.value.items.length === 0,
);

// Пустой список и пустой результат фильтра — разные подсказки
const emptyTitle = computed(() =>
  hasFiltersApplied.value ? t('capital.listEmpty.filterTitle') : t('capital.componentsTreeWidget.emptyTitle'),
);
const emptyBody = computed(() =>
  hasFiltersApplied.value ? t('capital.listEmpty.filterBody') : t('capital.componentsTreeWidget.emptyBody'),
);

const hasMorePages = computed(() => nextPage.value <= lastPage.value);

/** Фильтр ленты компонентов по свойствам виджета. */
function componentsFilter(): IProjectsFilter {
  const filter: IProjectsFilter = {
    coopname: props.coopname || info.coopname,
    // Плоский список: только компоненты, без первого уровня проектов
    is_component: true,
  };
  if (props.statuses?.length) filter.statuses = props.statuses as IProjectsFilter['statuses'];
  if (props.priorities?.length) filter.priorities = props.priorities as IProjectsFilter['priorities'];
  if (props.master) filter.master = props.master;
  if (props.origin) filter.origin = props.origin;
  return filter;
}

// `window` — перечитывание по ленте изменений: все уже загруженные страницы
// одним запросом, тихо, с сохранением позиции ленты.
const loadComponents = async (page = 1, append = false, window?: LiveWindow) => {
  if (!window) loading.value = true;

  try {
    await projectStore.loadComponents(
      {
        filter: componentsFilter(),
        options: {
          ...(window?.options ?? { page, limit: PAGE_SIZE }),
          sortBy: props.sortBy || '_created_at',
          sortOrder: props.sortOrder || 'DESC',
        },
      },
      append,
    );

    // Страницы считаем в размере ленты: окно перечитывания грузит их разом.
    lastPage.value = Math.max(1, Math.ceil(projectStore.components.totalCount / PAGE_SIZE));
    nextPage.value = (window?.pages ?? page) + 1;

    emit(
      'dataLoaded',
      projectStore.components.items.map((component) => component.project_hash),
    );
  } catch (error) {
    console.error('Ошибка при загрузке компонентов:', error);
    if (!window) FailAlert(t('capital.componentsTreeWidget.loadError'));
  } finally {
    loading.value = false;
  }
};

// Живой список компонентов — по ленте изменений Благороста, тихо.
useLiveReload(CAPITAL_LIVE_TABLES, () => loadComponents(1, false, liveWindow(nextPage.value - 1, PAGE_SIZE)));

const loadNextPage = () => {
  if (loading.value || !hasMorePages.value) return;
  void loadComponents(nextPage.value, true);
};

/** Наблюдатель за сентинелом переустанавливается: элемент исчезает на последней странице. */
const observeSentinel = async () => {
  await nextTick();
  observer?.disconnect();
  if (!sentinelRef.value) return;
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadNextPage();
    },
    { rootMargin: '200px' },
  );
  observer.observe(sentinelRef.value);
};

const resetList = () => {
  nextPage.value = 1;
  lastPage.value = 1;
  projectStore.components = {
    items: [],
    totalCount: 0,
    totalPages: 1,
    currentPage: 1,
  };
};

onMounted(async () => {
  const cached = projectStore.components.items || [];
  if (listMemory.filterKey === filterKey.value && cached.length > 0) {
    // Возврат на список: лента в сторе — восстанавливаем пагинацию из её
    // длины и позицию прокрутки, без сетевого запроса
    nextPage.value = Math.floor(cached.length / PAGE_SIZE) + 1;
    lastPage.value = projectStore.components.totalPages || 1;
    emit('dataLoaded', cached.map((c) => c.project_hash));
    await nextTick();
    if (scrollAreaRef.value) scrollAreaRef.value.scrollTop = listMemory.scrollTop;
    await observeSentinel();
    return;
  }
  await loadComponents(1, false);
  await observeSentinel();
});

onBeforeUnmount(() => {
  listMemory.scrollTop = scrollAreaRef.value?.scrollTop ?? 0;
  listMemory.filterKey = filterKey.value;
  observer?.disconnect();
  observer = null;
});

// Смена фильтров и сортировки перечитывает список с первой страницы
watch(
  [() => props.statuses, () => props.priorities, () => props.master, () => props.sortBy, () => props.sortOrder],
  async () => {
    resetList();
    await loadComponents(1, false);
    await observeSentinel();
  },
  { deep: true },
);

// Список вырос — сентинел уехал вниз, наблюдателя переустанавливаем
watch(
  () => components.value.items.length,
  () => {
    void observeSentinel();
  },
);
</script>

<style lang="scss" scoped>
// Скелетон первичной загрузки — строки повторяют высоту строк списка
.components-skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding: var(--p-4);

  .skel {
    height: var(--p-7);
  }
}

// Плоскость списка — та же (page-shell + surface), что у задач/артефактов
.page-surface.list-surface {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--p-surface);
}

// Колонка на высоту, которую даёт страница: лента скроллится внутри,
// пустое состояние (.empty-fill) забирает всё место и центрируется
.components-tree-widget {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.components-scroll-area {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

// Корневой уровень списка — свой левый отступ, как у строк проектов
// в мастерской (у вложенной строки компонента его задаёт родитель)
.component-row--root {
  padding-left: var(--p-3);
}

// Вложенный уровень (задачи компонента) — отступ каскада.
// Раскрытый блок подкрашен целиком — однородный фон вместо линий
.component-row__nested {
  padding-left: var(--p-7);
  min-width: 0;
  background: var(--p-surface-2);

  :deep(.list-surface) {
    background: transparent;
  }

  @media (max-width: 640px) {
    padding-left: var(--p-4);
  }
}

.components-sentinel {
  display: flex;
  justify-content: center;
  padding: var(--p-3);
  min-height: var(--p-6);
}


</style>
