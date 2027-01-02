<template lang="pug">
.document-cards
  //- Загрузка — канон-скелетоны внутри единой поверхности списка.
  .document-cards__surface(v-if='loading && !documents.length')
    .document-cards__skel-row(v-for='i in 5', :key='i')
      q-skeleton(type='text', width='48%')
      q-skeleton(type='text', width='28%')

  .document-cards__surface(v-else-if='documents.length')
    DocumentRow(
      v-for='doc in documents',
      :key='getDocumentPackageHash(doc)',
      :document='toRowDoc(doc)',
      flush,
      @open='openDocument(getDocumentPackageHash(doc))'
    )
      template(#actions)
        BaseButton(
          variant='ghost',
          size='sm',
          icon-only,
          :aria-label='$t("cooperative.documentCardsList.downloadPackageAriaLabel")',
          :title='$t("cooperative.documentCardsList.downloadPackageAriaLabel")',
          :loading='Boolean(downloadingPackages.get(packageKey(doc)))',
          @click='downloadPackage(doc)'
        )
          template(#icon-left)
            q-icon(name='download', size='17px')

  EmptyState(
    v-else,
    :title='$t("cooperative.documentCardsList.emptyTitle")',
    :body='$t("cooperative.documentCardsList.emptyBody")'
  )
    template(#icon)
      q-icon(name='description', size='48px')

  .document-cards__foot(v-if='documents.length')
    span.document-cards__range {{ rangeLabel }}
    BaseButton(
      v-if='hasMore',
      variant='secondary',
      size='sm',
      :loading='loading',
      @click='$emit("load")'
    ) {{ $t('cooperative.documentCardsList.loadMoreLabel') }}
</template>

<script setup lang="ts">
import { reactive, computed } from 'vue';
import { DocumentRow } from 'src/shared/ui/domain/DocumentRow';
import type { DocumentRowDoc } from 'src/shared/ui/domain/DocumentRow';
import { BaseButton, EmptyState } from '@coopenomics/ui-kit';
import { FailAlert } from 'src/shared/api';
import {
  prepareDocumentPackageArchive,
  getSignersListFromDocumentPackage,
  getDocumentPackageHash,
  getDocumentDisplayTitle,
  getDocumentContextSummary,
  getDocumentSignedDate,
  getProtocolDecisionId,
  getExtraAttachmentsCount,
  getDocumentVisualKind,
} from 'src/shared/lib/document';
import { saveBlob } from 'src/shared/lib/utils';
import { DocumentModel } from 'src/entities/Document';
import type { IDocumentPackageAggregate } from 'src/entities/Document/model';
import { t } from 'src/shared/i18n';

interface IPagination {
  totalCount: number;
  totalPages: number;
  currentPage: number;
}

const props = defineProps<{
  documents: IDocumentPackageAggregate[];
  loading: boolean;
  pagination?: IPagination;
}>();

defineEmits<{
  (e: 'load'): void;
}>();

const { openDocument } = DocumentModel.useDocumentNavigation();

const downloadingPackages = reactive(new Map<string, boolean>());

// Маппинг агрегата в канон-строку документа. Протокол совета выносим
// зелёным бейджем справа, чтобы сразу было видно, что решение принято и подписано.
function toRowDoc(row: IDocumentPackageAggregate): DocumentRowDoc {
  const signers = getSignersListFromDocumentPackage(row);
  const protocolId = getProtocolDecisionId(row);
  const extraCount = getExtraAttachmentsCount(row);
  return {
    type: getDocumentVisualKind(row),
    title: getDocumentDisplayTitle(row),
    date: getDocumentSignedDate(row) || undefined,
    author: signers.length ? signers.join(', ') : undefined,
    subtitle: getDocumentContextSummary(row),
    description:
      extraCount > 0
        ? t('cooperative.documentCardsList.relatedDocumentsLabel', { related: extraCount })
        : undefined,
    badge:
      protocolId !== null
        ? { label: t('cooperative.documentCardsList.protocolBadge', { id: protocolId }), variant: 'pos' }
        : undefined,
  };
}

const hasMore = computed(
  () => (props.pagination?.currentPage ?? 1) < (props.pagination?.totalPages ?? 1),
);

const rangeLabel = computed(() => {
  const total = props.pagination?.totalCount ?? props.documents.length;
  const shown = props.documents.length;
  return shown ? t('cooperative.documentCardsList.rangeLabel', { shown, total }) : t('cooperative.documentCardsList.rangeEmptyLabel', { total });
});

// Ключ для индикатора скачивания — global_sequence пакета (как в таблице).
function packageKey(row: IDocumentPackageAggregate): string {
  return String(row?.statement?.action?.global_sequence ?? getDocumentPackageHash(row));
}

const downloadPackage = async (
  packageAggregate: IDocumentPackageAggregate,
): Promise<void> => {
  const key = packageKey(packageAggregate);
  try {
    downloadingPackages.set(key, true);
    const { blob, archiveName } = await prepareDocumentPackageArchive(packageAggregate);
    saveBlob(blob, `${archiveName}.zip`);
  } catch (error) {
    console.error('Ошибка при скачивании пакета документов:', error);
    FailAlert(t('cooperative.documentCardsList.downloadArchiveError'));
  } finally {
    downloadingPackages.delete(key);
  }
};
</script>

<style lang="scss" scoped>
.document-cards {
  width: 100%;
}

.document-cards__surface {
  display: flex;
  flex-direction: column;
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  box-shadow: var(--p-shadow-card);
  overflow: hidden;
}

.document-cards__surface > :deep(.document-row + .document-row) {
  border-top: 1px solid var(--p-line);
}

.document-cards__skel-row {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
  padding: var(--p-3, 12px) var(--p-5, 20px);
}

.document-cards__skel-row + .document-cards__skel-row {
  border-top: 1px solid var(--p-line);
}

.document-cards__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3, 12px);
  margin-top: var(--p-4, 16px);
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
}
</style>
