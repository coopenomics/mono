<template lang="pug">
//- Родитель списка документов пайщика: деталь — child (подсветка «Документы» в matched).
router-view(v-if='!isDocumentsRoot')
q-page.documents-page(v-else)
  ListOfDocumentsWidget(
    :username="username"
    :filter="{}"
    :showFilter="false"
    :initialDocumentType="typeForToggle"
  )

  //- Фильтры, сортировка и поиск — действия страницы через canon Teleport в шапку.
  Teleport(to='#header-actions-host', defer)
    DocumentsToolbarActions(:username='username')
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

@media (max-width: 768px) {
  .documents-page {
    padding: var(--p-4, 16px);
  }
}
</style>
