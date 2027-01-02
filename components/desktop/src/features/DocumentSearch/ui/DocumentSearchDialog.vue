<template lang="pug">
BaseDialog(
  v-model='isOpen'
  :title='$t("documentSearch.searchButton.tooltip")'
  size='lg'
  :close-on-backdrop='true'
  :close-on-escape='true'
)
  BaseInput(
    v-model='searchQuery'
    :placeholder='$t("documentSearch.documentSearchDialog.placeholder")'
    type='search'
    autofocus
    @update:model-value='onSearch'
  )
    template(#prepend)
      q-icon(name='search' size='20px')

  .document-search__loading(v-if='loading')
    q-spinner(color='primary' size='32px')

  .document-search__results(v-else-if='results.length > 0')
    q-list(separator)
      q-item(
        v-for='result in results'
        :key='result.hash'
        clickable
        @click='openDocument(result)'
      )
        q-item-section
          q-item-label.document-search__title {{ result.full_title }}
          q-item-label(caption)
            .document-search__meta
              BaseBadge(v-if='result.signer' variant='neutral') {{ result.signer }}
              span.text-grey-7 {{ formatDate(result.created_at) }}

  .document-search__state(v-else-if='searchQuery.length >= 2 && !loading')
    q-icon(name='search_off' size='40px')
    .document-search__state-text {{ $t('documentSearch.documentSearchDialog.empty') }}

  .document-search__state(v-else)
    .document-search__state-text {{ $t('documentSearch.documentSearchDialog.hint') }}
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { uiLocale } from 'src/shared/i18n';
import { client } from 'src/shared/api/client'
import { BaseBadge, BaseDialog, BaseInput } from '@coopenomics/ui-kit';
import { DocumentModel } from 'src/entities/Document'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
}>()

const isOpen = ref(props.modelValue)
const searchQuery = ref('')
const results = ref<any[]>([])
const loading = ref(false)
let searchTimeout: ReturnType<typeof setTimeout> | null = null

watch(() => props.modelValue, (val) => { isOpen.value = val })
watch(isOpen, (val) => { emit('update:modelValue', val) })

function onSearch(query: string | number | null) {
  if (searchTimeout) clearTimeout(searchTimeout)

  const q = String(query || '')
  if (q.length < 2) {
    results.value = []
    return
  }

  loading.value = true
  // timing: debounce — поиск после паузы в наборе
  searchTimeout = setTimeout(async () => {
    try {
      const response = await client.Query({
        searchDocuments: [
          { data: { query: q, limit: 20 } },
          {
            hash: true,
            full_title: true,
            username: true,
            signer: true,
            coopname: true,
            registry_id: true,
            created_at: true,
            highlights: true,
          },
        ],
      })
      results.value = response.searchDocuments || []
    } catch (e) {
      console.warn('Ошибка поиска:', e)
      results.value = []
    } finally {
      loading.value = false
    }
  }, 300)
}

const { openDocument: navigateToDocument } = DocumentModel.useDocumentNavigation()

// Открываем отдельную страницу документа по hash и закрываем диалог.
// Страница сама загрузит документ (работает и при прямом переходе по ссылке).
function openDocument(result: any) {
  if (result?.hash) navigateToDocument(String(result.hash))
  close()
}

function close() {
  isOpen.value = false
  searchQuery.value = ''
  results.value = []
}

function formatDate(dateStr: string): string {
  if (!dateStr) return ''
  try {
    return new Date(dateStr).toLocaleDateString(uiLocale(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    })
  } catch {
    return dateStr
  }
}
</script>

<style scoped lang="scss">
.document-search__loading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: var(--p-10, 72px);
}

.document-search__results {
  max-height: 60vh;
  overflow-y: auto;
}

.document-search__title {
  color: var(--p-ink);
  font-weight: 500;
}

.document-search__meta {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  margin-top: var(--p-1, 4px);
}

.document-search__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--p-2, 8px);
  padding: var(--p-6, 24px);
  color: var(--p-ink-2);
  text-align: center;
}

.document-search__state-text {
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink-2);
}
</style>
