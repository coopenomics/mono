<template lang="pug">
//- Вкладки раздела: подписанные документы кооператива и шаблоны документов
//- с их редакциями и утверждением советом. На странице отдельного документа
//- полоса не нужна.
//- Активная вкладка задаётся явно: маршрут шаблонов вложен в маршрут реестра,
//- и по `route.matched` таб «Документы» считал бы себя активным вместе с
//- «Шаблонами» — подсвечивались оба, а клик по «Документам» глотался.
PageTabs(v-if='showTabs', :tabs='tabs', :active-key='activeTab', hoist)
  template(#actions, v-if='isDocumentsRoot && !isMobile')
    DocumentsToolbarActions(:username='targetUsername')
//- Родитель реестра: деталь документа и вкладка шаблонов — child
//- (подсветка «Реестр документов» в matched).
router-view(v-if='!isDocumentsRoot', @changed='loadAttention')
q-page.documents-page(v-else)
  ParticipantContextBar.q-mb-md(
    v-if='filterUsername',
    :username='filterUsername',
    :from='fromOrigin',
    @clear='clearParticipantFilter'
  )
  .documents-page__toolbar(v-if='isMobile')
    DocumentsToolbarActions(:username='targetUsername')
  ListOfDocumentsWidget(
    :key='targetUsername',
    :username='targetUsername',
    :filter='{}',
    :showFilter='false',
    :initialDocumentType='typeForToggle',
    journal
  )
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ParticipantContextBar } from 'src/entities/Account';
import { useSystemStore } from 'src/entities/System/model';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { ListOfDocumentsWidget, DocumentsToolbarActions } from 'src/widgets/Cooperative/Documents/ListOfDocuments/ui';
import { SearchHeaderAction } from 'src/features/DocumentSearch';
import { useHeaderActions, useWindowSize } from 'src/shared/hooks';
import { PageTabs } from '@coopenomics/ui-kit';
import type { PageTab } from '@coopenomics/ui-kit';
import { documentTemplatesApi, DOCUMENT_TEMPLATES_LIVE_TABLES } from 'src/pages/Cooperative/DocumentTemplates';
import { useLiveReload } from 'src/shared/lib/realtime';
import type { DocumentType } from 'src/entities/Document/model/types';
import { t } from 'src/shared/i18n';

const route = useRoute();
const router = useRouter();
const system = useSystemStore();
const { isMobile } = useWindowSize();
const { info } = system;
const coopname = computed(() => info.coopname);
const filterUsername = computed(() =>
  typeof route.query.username === 'string' ? route.query.username : '',
);
const fromOrigin = computed(() =>
  typeof route.query.from === 'string' ? route.query.from : undefined,
);
const targetUsername = computed(() => filterUsername.value || coopname.value);

const clearParticipantFilter = (): void => {
  const nextQuery = { ...route.query };
  delete nextQuery.username;
  delete nextQuery.from;
  void router.replace({ name: route.name ?? 'documents', params: route.params, query: nextQuery });
};
const isDocumentsRoot = computed(() => route.name === 'documents');
const isTemplates = computed(() => route.name === 'document-templates');
const isPowersOfAttorney = computed(() => route.name === 'document-powers-of-attorney');
const isVerifier = computed(() => route.name === 'document-verifier');
const showTabs = computed(
  () => isDocumentsRoot.value || isTemplates.value || isPowersOfAttorney.value || isVerifier.value,
);
const activeTab = computed(() =>
  isTemplates.value ? 'templates' : isPowersOfAttorney.value ? 'powers' : isVerifier.value ? 'verifier' : 'documents',
);

// Вкладка доверенностей — при праве на реестр доверенностей кооператива (ядро).
const desktop = useDesktopStore();
const canSeePowersOfAttorney = computed(() =>
  (desktop.currentDesktop?.workspaces ?? []).some((ws) => desktop.hasGrant(ws.name, 'PowerOfAttorney:read:all')),
);
const canSeeVerifier = computed(() =>
  (desktop.currentDesktop?.workspaces ?? []).some((ws) => desktop.hasGrant(ws.name, 'Document:verify')),
);

// Счётчик на вкладке шаблонов: документы, ждущие решения совета. Считает
// сервер, чтобы вкладку не забывали, пока есть неутверждённые редакции.
const attention = ref(0);
const loadAttention = async () => {
  if (!coopname.value) return;
  try {
    attention.value = await documentTemplatesApi.loadDocumentTemplatesAttention(coopname.value);
  } catch {
    attention.value = 0;
  }
};

// Счётчик живёт по тем же таблицам, что и реестр шаблонов.
useLiveReload(DOCUMENT_TEMPLATES_LIVE_TABLES, loadAttention);

const tabs = computed((): PageTab[] => [
  { key: 'documents', label: t('cooperative.listOfDocumentsPage.documentsTab'), routeName: 'documents' },
  ...(canSeePowersOfAttorney.value
    ? [{ key: 'powers', label: t('cooperative.listOfDocumentsPage.powersOfAttorneyTab'), routeName: 'document-powers-of-attorney' }]
    : []),
  { key: 'templates', label: t('cooperative.listOfDocumentsPage.templatesTab'), routeName: 'document-templates', count: attention.value || undefined },
  ...(canSeeVerifier.value
    ? [{ key: 'verifier', label: t('cooperative.listOfDocumentsPage.verifierTab'), routeName: 'document-verifier' }]
    : []),
]);
// «Все входящие» (newsubmitted) → status не ограничивается → совет видит ВСЕ документы кооператива
// (submitted + resolved), как и пайщик в своём реестре. Переключатель скрыт (showFilter=false),
// поэтому это и есть итоговая выборка реестра совета.
const typeForToggle = ref<DocumentType>('newsubmitted');

const { registerAction, clearActions } = useHeaderActions();

function registerSearchAction(): void {
  const hasSearch = (info as { features?: { search?: boolean } })?.features?.search === true;
  if (!hasSearch) return;
  registerAction({
    id: 'document-search',
    component: SearchHeaderAction,
    order: 10,
  });
}

onMounted(() => {
  if (isDocumentsRoot.value) registerSearchAction();
  void loadAttention();
});

watch(coopname, (cn) => {
  if (cn) void loadAttention();
});

watch(isDocumentsRoot, (isRoot) => {
  if (isRoot) registerSearchAction();
  else clearActions();
});

onBeforeUnmount(() => {
  clearActions();
});
</script>

<style lang="scss" scoped>
/* Поля страницы как в реестре пайщиков — таблица сама обрамлена (.table-wrap) */
.documents-page {
  padding: var(--p-6, 24px);
}

.documents-page__toolbar {
  display: flex;
  justify-content: space-between;
  margin-bottom: var(--p-3, 12px);
}

.documents-page__toolbar :deep(.documents-toolbar) {
  width: 100%;
  justify-content: space-between;
}

@media (max-width: 768px) {
  .documents-page {
    padding: var(--p-4, 16px);
  }
}
</style>
