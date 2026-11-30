<template lang="pug">
// Одна surface-плоскость: «+ Добавить» и список на одном фоне.
// --fill: на вкладке задач тянется на высоту page-surface (без 100vh-скролла).
// Вложенный compact — без --fill, белое-на-белом визуально невидимо.
.list-surface(:class="{ 'list-surface--fill': !compact }")
  //- Полноэкранный режим с виртуальным скроллом (для отдельных страниц)
  .issues-scroll-area(v-if='!compact && (onLoading || issues?.items?.length)', ref='scrollAreaRef')
    // Полоска-добавлялка — только мастеру (can_manage_issues)
    CreateIssueButton(v-if='canManageIssues', :project-hash='projectHash', row)

    q-table(
      ref='tableRef',
      :rows='issues?.items || []',
      :columns='columns',
      row-key='_id',
      :pagination='pagination',
      :loading='onLoading',
      flat,
      square,
      hide-header,
      hide-pagination,
      virtual-scroll,
      @virtual-scroll='onScroll',
      :virtual-scroll-target='".issues-scroll-area"',
      :virtual-scroll-item-size='48',
      :virtual-scroll-sticky-size-start='48',
      :rows-per-page-options='[0]'
    )
      template(#body='props')
        q-tr(:props='props')
          q-td
            IssueListRow(
              :issue='props.row'
              :is-private='isPrivateList'
              @click='handleIssueClick'
            )

  // Пустое состояние — канон EmptyState по центру экрана
  .empty-fill(v-else-if='!compact')
    EmptyState(
      :title='$t("capital.issuesListWidget.emptyTitle")',
      :body='$t("capital.issuesListWidget.emptyBody")'
    )
      template(#icon)
        q-icon(name='task_alt')

  //- Компактный режим без фиксированной высоты (для вложенного использования)
  template(v-else)
    // Полоска-добавлялка — только мастеру (can_manage_issues)
    CreateIssueButton(
      v-if='canManageIssues',
      :project-hash='projectHash',
      row
    )

    q-table(
      :rows='issues?.items || []',
      :columns='columns',
      row-key='_id',
      :pagination='compactPagination',
      :loading='loading',
      flat,
      square,
      hide-header,
      hide-pagination,
      :rows-per-page-options='[0]'
    )
      template(#body='props')
        q-tr(:props='props')
          q-td
            IssueListRow(
              :issue='props.row'
              :is-private='isPrivateList'
              @click='handleIssueClick'
            )

      // Канон-пустое состояние вместо дефолтного q-table no-data
      template(#no-data)
        .list-empty
          q-icon(name='inbox', size='20px')
          span {{ $t('capital.issuesListWidget.emptyText') }}

</template>
<script lang="ts" setup>
import { ref, onMounted, onBeforeUnmount, computed, watch, nextTick } from 'vue';
import { useLiveReload, liveWindow, type LiveWindow } from 'src/shared/lib/realtime';
import { CAPITAL_LIVE_TABLES } from 'app/extensions/capital/shared/lib/live';
import {
  type IIssue,
  useIssueStore,
} from 'app/extensions/capital/entities/Issue/model';
import { useSystemStore } from 'src/entities/System/model';
import { FailAlert } from 'src/shared/api';
import { EmptyState } from '@coopenomics/ui-kit';
import { CreateIssueButton } from 'app/extensions/capital/features/Issue/CreateIssue';
import IssueListRow from './IssueListRow.vue';
import { t } from '../../../i18n';

// Память списка между заходами: скролл и ключ фильтра (данные ленты — в
// сторе, per-project). Возврат «назад» с задачи восстанавливает позицию и
// пагинацию без перезагрузки; чужой фильтр — сброс. См. тот же приём в
// ProjectsListWidget (listMemory).
const listMemory = { filterKey: '', scrollTop: 0 };

const props = defineProps<{
  projectHash: string;
  statuses?: string[];
  priorities?: string[];
  master?: string;
  creators?: string[];
  compact?: boolean;
  /** Право мастера на управление задачами — без него полоска «Добавить задачу» скрыта */
  canManageIssues?: boolean;
  /** Личный проект/компонент — показать щит у задач */
  isPrivate?: boolean;
  sortBy?: string;
  sortOrder?: 'ASC' | 'DESC';
}>();

const emit = defineEmits<{
  issueClick: [issue: IIssue];
}>();

const isPrivateList = computed(() => !!props.isPrivate);

const issueStore = useIssueStore();
const { info } = useSystemStore();

const loading = ref(false);
const onLoading = ref(false);
const tableRef = ref(null);
const nextPage = ref(1);
const lastPage = ref(0);
const scrollAreaRef = ref<HTMLElement | null>(null);

const pageSize = computed(() => (props.compact ? 50 : 5));

const filterKey = computed(() =>
  JSON.stringify([
    props.projectHash,
    props.statuses,
    props.priorities,
    props.creators,
    props.master,
    props.sortBy,
    props.sortOrder,
    props.compact,
  ]),
);

// Пагинация для виртуального скролла (полноэкранный режим)
const pagination = ref({
  sortBy: '_created_at',
  descending: true,
  page: 1,
  rowsPerPage: 0,
  rowsNumber: 0,
});

// Пагинация для компактного режима (показываем все загруженные элементы)
const compactPagination = ref({
  sortBy: '_created_at',
  descending: true,
  page: 1,
  rowsPerPage: 0,
});

// Реактивная связь с store вместо локального копирования
const issues = computed(() => issueStore.getProjectIssues(props.projectHash));

// Следим за изменениями projectHash и перезагружаем задачи
watch(() => props.projectHash, async (newProjectHash, oldProjectHash) => {
  if (newProjectHash && newProjectHash !== oldProjectHash) {
    resetScrollState();
    await loadIssues(1, false);
  }
});

// Следим за изменениями фильтров и сбрасываем состояние
watch([() => props.statuses, () => props.priorities, () => props.creators, () => props.master, () => props.sortBy, () => props.sortOrder], () => {
  resetScrollState();
  loadIssues(1, false);
}, { deep: true });

// Живой список задач: создание, смена статуса, исполнителя и оценки приходят
// по ленте изменений Благороста — показанное перечитывается тихо.
useLiveReload(CAPITAL_LIVE_TABLES, () => {
  if (!props.projectHash || !issues.value) return;
  return loadIssues(1, false, liveWindow(nextPage.value - 1, pageSize.value));
});

// Функция обработки виртуального скролла
const onScroll = ({ to, ref }) => {
  if (!issues.value) {
    return;
  }
  const lastIndex = issues.value.items.length - 1;

  if (
    loading.value !== true &&
    onLoading.value !== true &&
    nextPage.value <= lastPage.value &&
    to === lastIndex
  ) {
    // Резервируем номер страницы до завершения запроса: иначе loadIssues в finally
    // сбросит onLoading раньше nextPage++, виртуальный скролл может запросить ту же страницу снова.
    const pageToLoad = nextPage.value;
    nextPage.value += 1;
    onLoading.value = true;

    // timing: ui — подгрузка следующей страницы после остановки виртуальной прокрутки.
    setTimeout(() => {
      if (pageToLoad > lastPage.value || loading.value) {
        nextPage.value -= 1;
        onLoading.value = false;
        return;
      }

      loadIssues(pageToLoad, true)
        .catch(() => {
          nextPage.value -= 1;
        })
        .finally(() => {
          onLoading.value = false;
          nextTick(() => {
            ref.refresh();
          });
        });
    }, 500);
  }
};

// Функция сброса состояния бесконечного скролла
const resetScrollState = () => {
  nextPage.value = 1;
  lastPage.value = 0;
  pagination.value.rowsNumber = 0;
};

// Ровно одна колонка: тело рендерит всю строку одной ячейкой (IssueListRow),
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

// Загрузка задач компонента
// `window` — перечитывание по ленте изменений: все уже загруженные страницы
// одним запросом, тихо, с сохранением позиции ленты.
const loadIssues = async (page = 1, append = false, window?: LiveWindow) => {
  if (window) {
    // тихо: индикаторы не трогаем
  } else if (!append) {
    loading.value = true;
  } else {
    onLoading.value = true;
  }

  try {
    const filter: any = {
      coopname: info.coopname,
      project_hash: props.projectHash,
    };

    // Добавляем дополнительные фильтры, если они переданы
    if (props.statuses?.length) {
      filter.statuses = props.statuses;
    }
    if (props.priorities?.length) {
      filter.priorities = props.priorities;
    }
    if (props.creators?.length) {
      filter.creators = props.creators;
    }
    if (props.master) {
      filter.master = props.master;
    }

    await issueStore.loadIssues({
      filter,
      options: {
        page: window ? 1 : page,
        limit: window ? window.options.limit : pageSize.value, // В компактном режиме загружаем больше, в полноэкранном — постранично
        sortBy: props.sortBy || '_created_at',
        sortOrder: props.sortOrder || 'DESC',
      },
    }, props.projectHash, append); // Передаем projectHash и флаг append для объединения результатов

    if (issues.value) {
      lastPage.value = window
        ? Math.max(1, Math.ceil(issues.value.totalCount / pageSize.value))
        : issues.value.totalPages || 1;
      pagination.value.rowsNumber = issues.value.totalCount;

      if (window) {
        nextPage.value = window.pages + 1;
      } else if (!append) {
        nextPage.value = 2;
      }
    }
  } catch (error) {
    console.error('Ошибка при загрузке задач компонента:', error);
    if (!window) FailAlert(t('capital.issuesListWidget.loadError'));
  } finally {
    loading.value = false;
    onLoading.value = false;
  }
};


// Обработчик клика по заголовку задачи
const handleIssueClick = (issue: IIssue) => {
  emit('issueClick', issue);
};

// Инициализация: возврат на список восстанавливает ленту из стора,
// пагинацию и прокрутку — без перезагрузки и сетевого запроса
onMounted(async () => {
  const cached = issues.value;
  if (listMemory.filterKey === filterKey.value && (cached?.items.length ?? 0) > 0) {
    nextPage.value = Math.floor(cached!.items.length / pageSize.value) + 1;
    lastPage.value = cached!.totalPages || 1;
    pagination.value.rowsNumber = cached!.totalCount;
    await nextTick();
    if (scrollAreaRef.value) scrollAreaRef.value.scrollTop = listMemory.scrollTop;
    return;
  }
  await loadIssues(1, false);
});

onBeforeUnmount(() => {
  listMemory.scrollTop = scrollAreaRef.value?.scrollTop ?? 0;
  listMemory.filterKey = filterKey.value;
});

</script>

<style lang="scss" scoped>
// Рабочая плоскость списка: button+table на --p-surface, без рамки —
// при вложении в другую surface визуально сливается
.list-surface {
  background: var(--p-surface);
}

// На вкладке задач — заполняет page-surface, скролл внутри
.list-surface--fill {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

// Остаток экрана: таблица продолжает быть внутренним скроллом,
// пустое состояние (.empty-fill) — канон, по центру
.issues-scroll-area {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

// table-layout: fixed + width: 100% — иначе html-table ужимает колонки под
// контент: длинный title распирает строку шире контейнера, actions-блок
// уезжает за правый край (наблюдалось на ComponentTasksPage с боковой панелью).
// Обязательно через :deep — <table.q-table> внутри QTable не несёт
// scoped-атрибут, без :deep правило молча не применяется
.list-surface :deep(.q-table) {
  table-layout: fixed;
  width: 100%;

  tr {
    min-height: 48px;
  }

  .q-td {
    padding: 0; // строка живёт в IssueListRow.vue со своими отступами
    overflow: hidden;
  }
}

// Канон-пустое состояние списка
.list-empty {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  width: 100%;
  padding: var(--p-3) var(--p-4);
  color: var(--p-ink-3);
  font-size: var(--p-fs-body-sm);
}
</style>
