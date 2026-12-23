<template lang="pug">
//- Родитель списка документов пайщика: деталь — child (подсветка «Документы» в matched).
router-view(v-if='!isDocumentsRoot')
q-page.documents-page(v-else)
  //- Компактная полоса фильтров и сортировки — как на столе совета в PageTabs,
  //- чтобы на телефоне кнопка «Поиск» в шапке не обрезалась и не теснилась.
  .documents-page__toolbar
    DocumentsToolbarActions(:username='username')

  ListOfDocumentsWidget(
    :username="username"
    :filter="{}"
    :showFilter="false"
    :initialDocumentType="typeForToggle"
  )

  //- Поиск по документам — главное действие страницы через canon Teleport в шапку.
  Teleport(to='#header-actions-host', defer)
    SearchHeaderAction(v-if='hasSearch')
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRoute } from 'vue-router'
import { useSessionStore } from 'src/entities/Session'
import { useSystemStore } from 'src/entities/System/model'
import { ListOfDocumentsWidget, DocumentsToolbarActions } from 'src/widgets/Cooperative/Documents/ListOfDocuments/ui'
import { SearchHeaderAction } from 'src/features/DocumentSearch'
import type { DocumentType } from 'src/entities/Document/model/types'

const route = useRoute()
const session = useSessionStore()
const { info } = useSystemStore()
const username = computed(() => session.username)
const typeForToggle = ref<DocumentType>('newsubmitted')
const isDocumentsRoot = computed(() => route.name === 'user-documents')
const hasSearch = computed(() => (info as { features?: { search?: boolean } })?.features?.search === true)
</script>

<style lang="scss" scoped>
.documents-page {
  padding: var(--p-6, 24px);
}

.documents-page__toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: var(--p-3, 12px);
}

@media (max-width: 768px) {
  .documents-page {
    padding: var(--p-4, 16px);
  }
}

@media (max-width: 600px) {
  .documents-page__toolbar {
    justify-content: space-between;
  }
  .documents-page__toolbar :deep(.documents-toolbar) {
    width: 100%;
    justify-content: space-between;
  }
}
</style>
