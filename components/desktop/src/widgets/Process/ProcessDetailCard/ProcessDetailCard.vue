<template lang="pug">
.process-detail
  //- Шапки у карточки нет: процесс называет место, где она стоит, — строка
  //- реестра процессов либо шапка страницы сущности (заказа).
  slot(name='summary')

  //- Загрузка: каркас на местах документов, операций и проводок.
  template(v-if='loading')
    section.process-detail__section
      h4.process-detail__title {{ $t('process.processDetailCard.documentsTitle') }}
      CardListSkeleton(:count='2')

    section.process-detail__section
      h4.process-detail__title {{ $t('process.processDetailCard.operationsTitle') }}
      BaseTable(:columns='opColumns', :rows='[]', row-key='globalSequence', loading, :skeleton-rows='3')

    section.process-detail__section
      h4.process-detail__title {{ $t('process.processDetailCard.postingsTitle') }}
      BaseTable(:columns='pstColumns', :rows='[]', row-key='key', loading, :skeleton-rows='3')
  template(v-else)
    //- Документы процесса в едином списке с волосяными разделителями (без
    //- отдельных карточек с тенью на каждый файл).
    section.process-detail__section
      h4.process-detail__title {{ $t('process.processDetailCard.documentsTitle') }}
      .process-detail__empty(v-if='!documents.length') {{ $t('process.processDetailCard.documentsEmpty') }}
      .process-detail__docs(v-else)
        DocumentRow.process-detail__doc(
          v-for='d in documents'
          :key='docHash(d)'
          :document='toDocRow(d)'
          flush
          @open='openDoc(d)'
        )

    //- Операции процесса (apply + корректировки)
    section.process-detail__section
      h4.process-detail__title {{ $t('process.processDetailCard.operationsTitle') }}
      .process-detail__empty(v-if='!operations.length') {{ $t('process.processDetailCard.operationsEmpty') }}
      BaseTable(
        v-else
        :columns='opColumns'
        :rows='operations'
        row-key='globalSequence'
        :clickable-rows='!!onOpenOperation'
        @row-click='(row) => onOpenOperation?.(row)'
      )
        template(#cell-date='{ row }')
          span.process-detail__date {{ formatDate(row.createdAt) }}
        template(#cell-label='{ row }')
          .process-detail__op-title {{ operationLabel(row) }}
          .process-detail__op-id № {{ row.globalSequence }}
        template(#cell-amount='{ row }')
          span.process-detail__amount {{ formatProcessAmount(row.quantity) }}

    //- Проводки процесса (Дт → Кт парами)
    section.process-detail__section
      h4.process-detail__title {{ $t('process.processDetailCard.postingsTitle') }}
      .process-detail__empty(v-if='!postings.length') {{ $t('process.processDetailCard.postingsEmpty') }}
      BaseTable(
        v-else
        :columns='pstColumns'
        :rows='postings'
        row-key='key'
        :clickable-rows='!!onOpenPosting'
        @row-click='(row) => onOpenPosting?.(row)'
      )
        template(#cell-date='{ row }')
          span.process-detail__date {{ formatDate(row.createdAt) }}
        template(#cell-operation='{ row }')
          .process-detail__op-title {{ row.operationCode ? operationLabel(row) : '—' }}
          .process-detail__op-id(v-if='row.debitGlobalSequence') № {{ row.debitGlobalSequence }}
        template(#cell-debit='{ row }')
          AccountCodeBadge(:account-code='accountCodeFromId(row.debitAccountId)')
        template(#cell-credit='{ row }')
          AccountCodeBadge(:account-code='accountCodeFromId(row.creditAccountId)')
        template(#cell-amount='{ row }')
          span.process-detail__amount {{ formatProcessAmount(row.quantity) }}

  //- Просмотр документа во всплывающем окне.
  DocumentViewerDialog(
    v-model='viewerOpen'
    :document-aggregate='viewerDoc'
    :title='viewerTitle'
  )
</template>

<script setup lang="ts">
import type { RegistrySource } from 'src/shared/lib/registry-source'
import { onMounted, ref } from 'vue'
import { Ledger2Contract, SovietContract } from 'cooptypes'
import { liveTable, useLiveReload } from 'src/shared/lib/realtime'
import { uiLocale, t } from 'src/shared/i18n'
import { FailAlert } from 'src/shared/api'
import { BaseTable, CardListSkeleton } from '@coopenomics/ui-kit'
import type { BaseTableColumn } from '@coopenomics/ui-kit'
import { DocumentRow, type DocumentRowDoc } from 'src/shared/ui/domain/DocumentRow'
import { DocumentViewerDialog } from 'src/shared/ui/domain/DocumentViewerDialog'
import type { IDocumentAggregate } from 'src/entities/Document/model'
import { useProcessStore, type IProcessDocument } from 'src/entities/Process'
import { useLedger2Store, type ILedger2Operation, type ILedger2Posting } from 'src/entities/Ledger2'
import { getShortNameFromCertificate } from 'src/shared/lib/utils/getNameFromCertificate'
import { formatDocumentCreatedAt } from 'src/shared/lib/utils/dates'
import { operationLabel, accountCodeFromId, formatProcessAmount } from 'src/shared/lib/ledger2'
import AccountCodeBadge from './AccountCodeBadge.vue'

const props = defineProps<{
  coopname: string
  processHash: string
  processType: string
  onOpenOperation?: (operation: ILedger2Operation) => void
  onOpenPosting?: (posting: ILedger2Posting) => void
  source?: RegistrySource
}>()

const processStore = useProcessStore()
const ledger2Store = useLedger2Store()

const loading = ref(true)
const documents = ref<IProcessDocument[]>([])
const operations = ref<ILedger2Operation[]>([])
const postings = ref<ILedger2Posting[]>([])

const viewerOpen = ref(false)
const viewerDoc = ref<IDocumentAggregate | null>(null)
const viewerTitle = ref('')

const opColumns: BaseTableColumn<ILedger2Operation>[] = [
  { key: 'date', label: t('process.processDetailCard.dateColumn'), width: '150px', nowrap: true },
  { key: 'label', label: t('process.processDetailCard.operationColumn') },
  { key: 'amount', label: t('process.processDetailCard.amountColumn'), align: 'right', numeric: true, nowrap: true, width: '140px' },
]

const pstColumns: BaseTableColumn<ILedger2Posting>[] = [
  { key: 'date', label: t('process.processDetailCard.dateColumn'), width: '150px', nowrap: true },
  { key: 'operation', label: t('process.processDetailCard.operationColumn') },
  { key: 'debit', label: t('process.processDetailCard.debitColumn'), align: 'center', width: '80px', nowrap: true },
  { key: 'credit', label: t('process.processDetailCard.creditColumn'), align: 'center', width: '80px', nowrap: true },
  { key: 'amount', label: t('process.processDetailCard.amountColumn'), align: 'right', numeric: true, nowrap: true, width: '140px' },
]

function formatDate(d: string | Date | null | undefined): string {
  if (!d) return '—'
  return new Date(d).toLocaleString(uiLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function docHash(d: IProcessDocument): string {
  const doc = d.document as any
  return doc?.hash || d.hash || ''
}

function toDocRow(d: IProcessDocument): DocumentRowDoc {
  const doc = d.document as any
  const raw = d.raw as any
  const signers: string[] = Array.isArray(doc?.signatures)
    ? doc.signatures
        .map((s: any) => getShortNameFromCertificate(s?.signer_certificate))
        .filter((x: string): x is string => !!x)
    : []
  return {
    type: 'pdf',
    title: doc?.meta?.title || raw?.full_title || t('process.processDetailCard.documentFallbackTitle'),
    date: formatDocumentCreatedAt(doc?.meta) || undefined,
    author: signers.length ? signers.join(', ') : undefined,
  }
}

function openDoc(d: IProcessDocument) {
  const doc = d.document as any
  viewerDoc.value = { document: d.document, rawDocument: d.raw } as unknown as IDocumentAggregate
  viewerTitle.value = doc?.meta?.title || (d.raw as any)?.full_title || t('process.processDetailCard.documentFallbackTitle')
  viewerOpen.value = true
}

async function load(): Promise<void> {
  try {
    const [view, history, post] = await Promise.all([
      processStore.loadProcess({ coopname: props.coopname, hash: props.processHash }, props.source),
      ledger2Store.loadHistory({
        coopname: props.coopname,
        processHash: props.processHash,
        actionNames: ['apply', 'walmove', 'revert'],
        limit: 100,
        sortOrder: 'ASC',
      }, props.source),
      ledger2Store.loadPostings({
        coopname: props.coopname,
        processHash: props.processHash,
        limit: 100,
        sortOrder: 'ASC',
      }, props.source),
    ])
    documents.value = view?.documents ?? []
    operations.value = history?.items ?? []
    postings.value = post?.items ?? []
  } catch (e) {
    FailAlert(e)
  } finally {
    loading.value = false
  }
}

onMounted(load)

useLiveReload(
  [
    liveTable(Ledger2Contract, Ledger2Contract.Tables.Accounts),
    liveTable(Ledger2Contract, Ledger2Contract.Tables.Wallets),
    liveTable(Ledger2Contract, Ledger2Contract.Tables.UserWallets),
    liveTable(SovietContract, SovietContract.Tables.Decisions),
    { code: 'core', table: 'signed_documents' },
  ],
  load,
)
</script>

<style scoped>
.process-detail__section {
  margin-top: var(--p-5);
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
}
.process-detail__title {
  margin: 0 0 var(--p-3);
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}
.process-detail__empty {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}
.process-detail__docs {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  background: var(--p-surface);
  overflow: hidden;
}
.process-detail__doc + .process-detail__doc {
  border-top: 1px solid var(--p-line);
}
.process-detail__date {
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}
.process-detail__op-title {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}
.process-detail__op-id {
  margin-top: 2px;
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-3);
}
.process-detail__amount {
  font-weight: 600;
  color: var(--p-ink);
}
</style>
