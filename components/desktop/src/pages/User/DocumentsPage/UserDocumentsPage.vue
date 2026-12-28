<template lang="pug">
PageTabs(v-if='showTabs', :tabs='tabs', :active-key='activeTab', hoist)
  template(#actions, v-if='isDocumentsRoot && !isMobile')
    DocumentsToolbarActions(:username='username')
//- Родитель списка документов пайщика: деталь и вкладка верификатора — child.
router-view(v-if='!isDocumentsRoot')
q-page.documents-page(v-else)
  .documents-page__toolbar(v-if='isMobile')
    DocumentsToolbarActions(:username='username')

  ListOfDocumentsWidget(
    :username='username',
    :filter='{}',
    :showFilter='false',
    :initialDocumentType='typeForToggle'
  )

  //- Поиск по документам — главное действие страницы через canon Teleport в шапку.
  Teleport(to='#header-actions-host', defer)
    SearchHeaderAction(v-if='hasSearch')
</template>

<script setup lang="ts">
import { ref, computed } from 'vue';
import { useRoute } from 'vue-router';
import { PageTabs } from '@coopenomics/ui-kit';
import type { PageTab } from '@coopenomics/ui-kit';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';
import { ListOfDocumentsWidget, DocumentsToolbarActions } from 'src/widgets/Cooperative/Documents/ListOfDocuments/ui';
import { SearchHeaderAction } from 'src/features/DocumentSearch';
import { useWindowSize } from 'src/shared/hooks';
import { t } from 'src/shared/i18n';
import type { DocumentType } from 'src/entities/Document/model/types';

const route = useRoute();
const session = useSessionStore();
const desktop = useDesktopStore();
const { info } = useSystemStore();
const { isMobile } = useWindowSize();
const username = computed(() => session.username);
const typeForToggle = ref<DocumentType>('newsubmitted');
const isDocumentsRoot = computed(() => route.name === 'user-documents');
const isVerifier = computed(() => route.name === 'user-document-verifier');
const showTabs = computed(() => isDocumentsRoot.value || isVerifier.value);
const activeTab = computed(() => (isVerifier.value ? 'verifier' : 'documents'));
const hasSearch = computed(() => (info as { features?: { search?: boolean } })?.features?.search === true);
const canSeeVerifier = computed(() =>
  (desktop.currentDesktop?.workspaces ?? []).some((ws) => desktop.hasGrant(ws.name, 'Document:verify')),
);

const tabs = computed((): PageTab[] => [
  { key: 'documents', label: t('user.documentsPage.documentsTab'), routeName: 'user-documents' },
  ...(canSeeVerifier.value
    ? [{ key: 'verifier', label: t('user.documentsPage.verifierTab'), routeName: 'user-document-verifier' }]
    : []),
]);
</script>

<style lang="scss" scoped>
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
