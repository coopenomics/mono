<template lang="pug">
.projects-list-widget
  // Плоскость списка — та же, что у задач/артефактов: скелетон, лента или
  // пустое состояние, всё по центру остатка экрана
  .page-surface.list-surface
    // Скелетон первичной загрузки (poll и догрузка обновляют список молча)
    .projects-skeleton(v-if='isInitialLoading')
      .skel(v-for='i in 8', :key='i')

    .projects-scroll-area(v-else-if='projects.items.length', ref='scrollAreaRef')
      q-table(
        ref='tableRef',
        :rows='projects?.items || []',
        :columns='columns',
        row-key='project_hash',
        :pagination='pagination',
        flat,
        square,
        hide-header,
        hide-pagination,
        virtual-scroll,
        @virtual-scroll='onScroll',
        :virtual-scroll-target='".projects-scroll-area"',
        :virtual-scroll-item-size='48',
        :virtual-scroll-sticky-size-start='48',
        :rows-per-page-options='[0]'
      )
        template(#body='props')
          q-tr(
            :props='props'
          )
            q-td
              .row.items-center.project-row
                // Кнопка раскрытия
                .col-auto.project-row__toggle
                  ExpandToggleButton(
                    :expanded='expanded[props.row.project_hash]',
                    @click='handleToggleExpand(props.row.project_hash)'
                  )

                // ID — плоский muted-текст фиксированной колонки (Linear-style)
                .col-auto.project-row__id
                  EntityIdBadge(
                    v-if='props.row.id'
                    :raw-id='props.row.id'
                    copy-on-click
                    address-clipboard
                    flat
                  )

                // Приоритет — компактная иконка слева, как у задач; статус ушёл чипом вправо
                .col-auto.row-status
                  ProjectPriorityChip(:project='props.row' variant='icon')

                // Избранное — рядом со статусом, до заголовка
                .col-auto.row-favorite
                  FavoriteStarButton(
                    :target-type='FavoriteTargetType.PROJECT',
                    :target-hash='props.row.project_hash'
                  )

                // Title
                .col.project-row__title-col
                  .list-item-title(
                    @click.stop='handleOpenProject(props.row.project_hash)'
                  )
                    PrivateShieldIcon(:show='props.row.origin === "local"')
                    span {{ props.row.title }}

                // Правая сетка строки: (слот времени) | (слот выравнивания) | действие —
                // время на уровне проекта пока скрыто — почти всегда нули
                .col-auto.row-cells
                  .cell-time
                  .cell-side
                    // Статус — чип с меню, тот же слот и рисунок, что у статуса задач
                    ProjectStatusChip(:project='props.row')
                  .cell-actions
                    // Мастер — ответственный за проект (зеркально исполнителям задач)
                    SetMasterAvatar(:project='props.row')

          // Слот для дополнительного контента проекта (ComponentsListWidget)
          q-tr.q-virtual-scroll--with-prev(
            no-hover,
            v-if='expanded[props.row.project_hash]',
            :key='`${props.row.project_hash}`'
          )
            //- Без colspan: в теле одна ячейка на строку, а colspan='100%'
            //- парсится браузером как 100 колонок и при table-layout: fixed
            //- сжимает строку проекта в ширину первой из них
            q-td.project-row__nested
              slot(name='project-content', :project='props.row')

    //- Пустое состояние — канон EmptyState по центру экрана
    .empty-fill(v-else)
      EmptyState(:title='emptyTitle', :body='emptyBody')
        template(#icon)
          q-icon(:name='hasFiltersApplied ? "search_off" : "folder_open"')
</template>

<script lang="ts" setup>
import { ref, onMounted, onBeforeUnmount, computed, watch, nextTick } from 'vue';
import { useLiveReload, liveWindow, type LiveWindow } from 'src/shared/lib/realtime';
import { CAPITAL_LIVE_TABLES } from 'app/extensions/capital/shared/lib/live';
import { useSystemStore } from 'src/entities/System/model';
import { FailAlert } from 'src/shared/api';
import { EmptyState } from '@coopenomics/ui-kit';
import { EntityIdBadge } from 'src/shared/ui';
import { ExpandToggleButton } from 'src/shared/ui/ExpandToggleButton';
import { useProjectStore } from 'app/extensions/capital/entities/Project/model';
import { SetMasterAvatar } from 'app/extensions/capital/features/Project/SetMaster';
import { ProjectPriorityChip } from 'app/extensions/capital/features/Project/SetPriority';
import { ProjectStatusChip } from 'app/extensions/capital/features/Project/UpdateProjectStatus';
import { FavoriteStarButton } from 'app/extensions/capital/features/Favorite/ToggleFavorite';
import { Zeus } from '@coopenomics/sdk';
import { isProject } from 'app/extensions/capital/shared/lib/project-utils';
import { PrivateShieldIcon } from 'app/extensions/capital/shared/ui';
import { t } from '../../i18n';

/**
 * Память списка между заходами (живёт на уровне модуля, переживает unmount).
 *
 * Сам виджет при переходе в проект уничтожается вместе со своим локальным
 * состоянием — из-за этого возврат «назад» раньше сбрасывал ленту на первую
 * страницу и терял позицию прокрутки. Данные ленты хранит стор; здесь — только
 * то, чего в сторе нет: позиция скролла и ключ фильтра, под которым лента
 * загружена. Совпал ключ и стор полон — заход восстанавливает всё как было,
 * без сетевого запроса; не совпал — обычная загрузка с нуля.
 */
const listMemory = { filterKey: '', scrollTop: 0 };

const FavoriteTargetType = Zeus.CapitalFavoriteTargetType;

const props = defineProps<{
  coopname?: string;
  expanded: Record<string, boolean>;

  statuses?: string[];
  priorities?: string[];
  hasIssuesWithStatuses?: string[];
  hasIssuesWithPriorities?: string[];
  master?: string;
  /** blockchain | local | any — по умолчанию backend режет blockchain */
  origin?: string;
  sortBy?: string;
  sortOrder?: 'ASC' | 'DESC';
}>();

const { info } = useSystemStore();
const emit = defineEmits<{
  toggleExpand: [projectHash: string];
  dataLoaded: [projectHashes: string[], totalComponents?: number];
  openProject: [projectHash: string];
  paginationChanged: [pagination: { page: number; rowsPerPage: number; sortBy: string; descending: boolean }];
}>();

const projectStore = useProjectStore();

const loading = ref(false);
const tableRef = ref(null);
const scrollAreaRef = ref<HTMLElement | null>(null);
const nextPage = ref(1);
const lastPage = ref(1);

// Лента в сторе валидна только для того фильтра, под которым загружена
const filterKey = computed(() =>
  JSON.stringify([
    props.coopname,
    props.statuses,
    props.priorities,
    props.hasIssuesWithStatuses,
    props.hasIssuesWithPriorities,
    props.master,
    props.origin,
    props.sortBy,
    props.sortOrder,
  ]),
);

// Используем computed для projects, чтобы всегда получать актуальные данные из store
// Фильтр isProject — защита от кратковременного попадания компонента в items
// (раньше loadProject добавлял любой hash в начало списка мастерской)
const projects = computed(() => {
  const raw = projectStore.projects;
  const items = (raw.items || []).filter((p) => isProject(p));
  return { ...raw, items };
});

// Проверяем, применены ли фильтры
const hasFiltersApplied = computed(() => {
  return (
    (props.statuses?.length ?? 0) > 0 ||
    (props.priorities?.length ?? 0) > 0 ||
    (props.hasIssuesWithStatuses?.length ?? 0) > 0 ||
    (props.hasIssuesWithPriorities?.length ?? 0) > 0 ||
    !!props.master
  );
});

// Проверяем, является ли текущая загрузка начальной (первой)
const isInitialLoading = computed(() => {
  return loading.value && projects.value.items.length === 0;
});

// Пустой список и пустой результат фильтра — разные подсказки
const emptyTitle = computed(() =>
  hasFiltersApplied.value ? t('capital.listEmpty.filterTitle') : t('capital.projectsListWidget.emptyTitle'),
);
const emptyBody = computed(() =>
  hasFiltersApplied.value ? t('capital.listEmpty.filterBody') : t('capital.projectsListWidget.emptyBody'),
);

// Пагинация
const pagination = ref({
  sortBy: '_created_at',
  descending: true,
  page: 1,
  rowsPerPage: 0,
  rowsNumber: 0,
});

// Загрузка проектов
// `window` — перечитывание по ленте изменений: все уже загруженные страницы
// одним запросом, тихо, с сохранением позиции ленты.
const loadProjects = async (page = 1, append = false, window?: LiveWindow) => {
  if (!window) loading.value = true;

  try {
    const filter: any = {
      coopname: props.coopname || info.coopname,
      parent_hash: '',
    };

    // Добавляем дополнительные фильтры, если они переданы
    if (props.statuses?.length) {
      filter.statuses = props.statuses;
    }
    if (props.priorities?.length) {
      filter.priorities = props.priorities;
    }
    if (props.hasIssuesWithStatuses?.length) {
      filter.has_issues_with_statuses = props.hasIssuesWithStatuses;
    }
    if (props.hasIssuesWithPriorities?.length) {
      filter.has_issues_with_priorities = props.hasIssuesWithPriorities;
    }
    if (props.master) {
      filter.master = props.master;
    }
    if (props.origin) {
      filter.origin = props.origin;
    }

    await projectStore.loadProjects({
      filter,
      options: {
        page: window ? 1 : page,
        limit: window ? window.options.limit : PAGE_SIZE, // Фиксированный размер страницы для бесконечного скролла
        sortBy: props.sortBy || pagination.value.sortBy,
        sortOrder: props.sortOrder || (pagination.value.descending ? 'DESC' : 'ASC'),
      },
    }, append);

    // Обновляем состояние пагинации из store
    lastPage.value = window
      ? Math.max(1, Math.ceil(projectStore.projects.totalCount / PAGE_SIZE))
      : projectStore.projects.totalPages || 1;
    pagination.value.rowsNumber = projectStore.projects.totalCount;

    if (window) {
      nextPage.value = window.pages + 1;
    } else if (!append) {
      nextPage.value = 2;
    }

    // Эмитим событие загрузки данных с актуальными ключами проектов
    const projectHashes = projectStore.projects.items.map(
      (project: any) => project.project_hash,
    );

    // Подсчитываем общее количество компонентов
    const totalComponents = projectStore.projects.items.reduce(
      (sum: number, project: any) => {
        return sum + (project.components?.length || 0);
      },
      0,
    );

    emit('dataLoaded', projectHashes, totalComponents);
  } catch (error) {
    console.error('Ошибка при загрузке проектов:', error);
    if (!window) FailAlert(t('capital.projectsListWidget.loadError'));
  } finally {
    loading.value = false;
  }
};

// Функция обработки виртуального скролла
const onScroll = ({ to, ref }) => {
  if (!projects.value) {
    return;
  }
  const lastIndex = projects.value.items.length - 1;

  if (
    loading.value !== true &&
    nextPage.value <= lastPage.value &&
    to === lastIndex
  ) {
    // Сразу резервируем номер страницы: иначе loadProjects сбросит loading в finally
    // раньше, чем nextPage++, и виртуальный скролл может запросить ту же страницу повторно (дубли в append).
    const pageToLoad = nextPage.value;
    nextPage.value += 1;
    loading.value = true;

    // timing: ui — подгрузка следующей страницы после остановки виртуальной прокрутки.
    setTimeout(() => {
      loadProjects(pageToLoad, true)
        .catch(() => {
          nextPage.value -= 1;
        })
        .finally(() => {
          loading.value = false;
          nextTick(() => {
            ref.refresh(); // Обновляем виртуальный скролл после загрузки
          });
        });
    }, 500); // Имитируем задержку загрузки
  }
};

// Функция сброса состояния бесконечного скролла
const resetScrollState = () => {
  nextPage.value = 1;
  lastPage.value = 1;
  // Очищаем store, чтобы сбросить projects (computed будет автоматически обновлен)
  projectStore.projects = {
    items: [],
    totalCount: 0,
    totalPages: 1,
    currentPage: 1,
  };
};

const handleToggleExpand = (projectHash: string) => {
  emit('toggleExpand', projectHash);
};

const handleOpenProject = (projectHash: string) => {
  emit('openProject', projectHash);
};


// PAGE_SIZE держим в одном месте: от него считается и загрузка, и
// восстановление номера следующей страницы из длины ленты
const PAGE_SIZE = 25;

// Живая лента мастерской: проекты, их компоненты и задачи меняются по ленте
// изменений Благороста — показанное перечитывается тихо, прокрутка на месте.
useLiveReload(CAPITAL_LIVE_TABLES, () => loadProjects(1, false, liveWindow(nextPage.value - 1, PAGE_SIZE)));

onMounted(async () => {
  const rawItems = projectStore.projects.items || [];
  if (listMemory.filterKey === filterKey.value && rawItems.length > 0) {
    // Возврат на список: лента уже в сторе — восстанавливаем пагинацию и
    // прокрутку, ничего не перезагружая
    nextPage.value = Math.floor(rawItems.length / PAGE_SIZE) + 1;
    lastPage.value = projectStore.projects.totalPages || 1;
    pagination.value.rowsNumber = projectStore.projects.totalCount;
    emit(
      'dataLoaded',
      rawItems.map((project: any) => project.project_hash),
      rawItems.reduce((sum: number, project: any) => sum + (project.components?.length || 0), 0),
    );
    await nextTick();
    if (scrollAreaRef.value) scrollAreaRef.value.scrollTop = listMemory.scrollTop;
    return;
  }
  await loadProjects(1, false);
});

// Позиция запоминается при уходе со списка (переход в проект уничтожает виджет)
onBeforeUnmount(() => {
  listMemory.scrollTop = scrollAreaRef.value?.scrollTop ?? 0;
  listMemory.filterKey = filterKey.value;
});

// Следим за изменениями фильтров и сбрасываем состояние
watch([() => props.statuses, () => props.priorities, () => props.hasIssuesWithStatuses, () => props.hasIssuesWithPriorities, () => props.master, () => props.sortBy, () => props.sortOrder], () => {
  resetScrollState();
  loadProjects(1, false);
}, { deep: true });

// Ровно одна колонка: тело рендерит всю строку одной ячейкой (.project-row),
// хедер скрыт. Больше колонок нельзя — virtual-scroll вставляет первой
// padding-строку с colspan = числу колонок, и table-layout: fixed сжимает
// единственную ячейку тела в ширину первой из N колонок
const columns = [
  {
    name: 'row',
    label: '',
    align: 'left' as const,
    field: '' as const,
    sortable: false,
  },
];
</script>

<style lang="scss" scoped>
// Скелетон первичной загрузки — строки повторяют высоту строк списка
.projects-skeleton {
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

// Высоту задаёт страница (flex-колонка .page-shell под шапкой);
// пустое состояние (.empty-fill) забирает остаток и центрируется
.projects-list-widget {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.projects-scroll-area {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

// table-layout: fixed — иначе auto-раскладка считает ширину ячейки по
// nowrap-контенту вложенных списков задач, таблица распирается шире
// вьюпорта и появляется горизонтальный скролл. Обязательно через :deep —
// <table.q-table> внутри QTable не несёт scoped-атрибут
.projects-scroll-area :deep(.q-table) {
  table-layout: fixed;
  width: 100%;
}

// Структурные ширины колонок строки проекта (привязаны к
// virtual-scroll-item-size=48 — не spacing, токенам не подлежат)
.project-row {
  padding-left: var(--p-3);
  padding-right: var(--p-3);
  min-height: 48px;
}

.project-row__toggle {
  width: 28px;
  flex-shrink: 0;
}

.project-row__id {
  min-width: 28px;
  padding-right: var(--p-1);
  flex-shrink: 0;
}

.row-status {
  width: 22px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

// Вложенный уровень (компоненты проекта) — отступ каскада задаёт родитель,
// сами виджеты при одиночном использовании отступа не имеют.
// Раскрытый блок подкрашен целиком — однородный фон вместо линий, как в
// разделе «Компоненты»: видно, где вложение начинается и где кончается
.project-row__nested {
  padding: 0 0 0 var(--p-7) !important;
  min-width: 0;
  background: var(--p-surface-2);

  :deep(.list-surface) {
    background: transparent;
  }

  @media (max-width: 640px) {
    padding-left: var(--p-4) !important;
  }
}

// Правая сетка строки — фиксированные колонки, общие для всех уровней
// дерева (проект/компонент/задача): время | статус | люди. Ширины плотные,
// по самому широкому контенту колонки — группа читается цельным блоком
// у правого края, без растянутых пустот
.row-cells {
  display: flex;
  align-items: center;
  gap: var(--p-3);
}

.cell-time {
  width: 80px;
  display: flex;
  justify-content: flex-end;
}

.cell-side {
  width: 112px;
  display: flex;
  justify-content: flex-end;
}

.cell-actions {
  width: 80px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--p-2);
}

@media (max-width: 640px) {
  .cell-time,
  .cell-side {
    display: none;
  }

  .cell-actions {
    width: auto;
  }
}

.row-meta {
  display: flex;
  align-items: center;
  gap: var(--p-1);
  color: var(--p-ink-3);
  white-space: nowrap;
}

.projects-scroll-area :deep(.q-table) {
  tr {
    min-height: 48px;
  }

  .q-td {
    padding: 0; // строка использует внутренние отступы .project-row
  }
}

:deep(.list-item-title) {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
  vertical-align: top;
  word-wrap: break-word;
  white-space: normal;
  font-size: var(--p-fs-body);
  font-weight: 500;
  cursor: pointer;
  transition: color 0.2s ease;

  &:hover {
    color: var(--p-primary);
  }
}
</style>
