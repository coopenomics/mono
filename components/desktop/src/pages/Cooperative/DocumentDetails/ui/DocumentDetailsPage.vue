<template lang="pug">
.document-details-page
  //- Липкий бар с возвратом к реестру, меткой протокола и скачиванием пакета.
  .document-details-page__bar
    button.document-back(type='button', @click='goBack')
      q-icon(name='arrow_back', size='18px')
      span {{ $t('cooperative.documentDetailsPage.backLabel') }}
    .document-details-page__bar-actions(v-if='!loading && document')
      BaseBadge(v-if='protocolId !== null', variant='pos')
        | {{ $t('cooperative.documentCardsList.protocolBadge', { id: protocolId }) }}
      BaseButton(
        variant='secondary',
        size='sm',
        :loading='downloadingPackage',
        @click='downloadPackage'
      )
        template(#icon-left)
          q-icon(name='download', size='16px')
        | {{ downloadButtonLabel }}

  .document-details-page__content
    div(v-if='loading')
      q-skeleton.q-mb-md.rounded-borders(type='rect', height='220px')
      q-skeleton.q-mb-md.rounded-borders(type='rect', height='140px')

    ComplexDocument(v-else-if='document', :documents='document')

    EmptyState(
      v-else,
      :title='$t("cooperative.documentDetailsPage.notFoundTitle")',
      :body='$t("cooperative.documentDetailsPage.notFoundBody")'
    )
      template(#icon)
        q-icon(name='search_off', size='48px')
</template>

<script setup lang="ts">
import { onMounted, ref, computed, onUnmounted, watch } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useRoute, useRouter } from 'vue-router';
import { ComplexDocument } from 'src/shared/ui/ComplexDocument';
import { BaseBadge, BaseButton, EmptyState } from '@coopenomics/ui-kit';
import { DocumentModel } from 'src/entities/Document';
import { useDesktopStore } from 'src/entities/Desktop';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';
import { FailAlert } from 'src/shared/api';
import {
  getDocumentDisplayTitle,
  getPackageDocumentsCount,
  getProtocolDecisionId,
  prepareDocumentPackageArchive,
} from 'src/shared/lib/document';
import { saveBlob } from 'src/shared/lib/utils';
import type { IDocumentPackageAggregate } from 'src/entities/Document/model/types';
import { t } from 'src/shared/i18n';

const route = useRoute();
const router = useRouter();
const documentStore = DocumentModel.useDocumentStore();
const desktopStore = useDesktopStore();
const session = useSessionStore();
const system = useSystemStore();

const coopname = computed(() => system.info.coopname || (route.params.coopname as string));
const routeCoopname = computed(() => (route.params.coopname as string) || system.info.coopname);
const documentHash = computed(() => route.params.hash as string);

const document = ref<IDocumentPackageAggregate | null>(null);
const loading = ref(true);
const downloadingPackage = ref(false);

// Заголовок документа — в шапку (вместо статичного «Документ»).
const documentTitle = computed(() => {
  if (!document.value) return t('cooperative.documentDetailsPage.defaultTitle');
  return getDocumentDisplayTitle(document.value) || t('cooperative.documentDetailsPage.defaultTitle');
});

const protocolId = computed(() => getProtocolDecisionId(document.value));

const downloadButtonLabel = computed(() =>
  getPackageDocumentsCount(document.value) > 1
    ? t('cooperative.documentDetailsPage.downloadPackageLabel')
    : t('cooperative.documentDetailsPage.downloadDocumentLabel'),
);

// Раздел выводим из имени роута (детерминированно даже при холодном deep-link,
// в отличие от activeWorkspaceName, который инициализируется асинхронно).
// Стол совета видит весь документооборот кооператива; пайщик — только свои документы.
const isCouncilDocument = computed(() => route.name === 'document-details');
const scopeUsername = computed(() =>
  isCouncilDocument.value ? coopname.value : session.username,
);
const targetRouteName = computed(() =>
  isCouncilDocument.value ? 'documents' : 'user-documents',
);

// Возврат к реестру документов (back-link под шапкой).
const goBack = (): void => {
  void router.push({
    name: targetRouteName.value,
    params: { coopname: routeCoopname.value },
  });
};

const downloadPackage = async (): Promise<void> => {
  if (!document.value || downloadingPackage.value) return;
  try {
    downloadingPackage.value = true;
    const { blob, archiveName } = await prepareDocumentPackageArchive(document.value);
    saveBlob(blob, `${archiveName}.zip`);
  } catch (error) {
    console.error('Ошибка при скачивании пакета документов:', error);
    FailAlert(t('cooperative.documentDetailsPage.downloadError'));
  } finally {
    downloadingPackage.value = false;
  }
};

const loadDocument = async (silent = false): Promise<void> => {
  if (!silent) loading.value = true;
  try {
    document.value = await documentStore.loadDocument(
      scopeUsername.value,
      documentHash.value,
    );
  } catch (error: any) {
    if (!silent) FailAlert(error);
  } finally {
    loading.value = false;
  }
};

// Решение совета, подпись и аннулирование пишут реестр signed_documents —
// открытый документ перечитывается сам.
useLiveReload([{ code: 'core', table: 'signed_documents' }], () => loadDocument(true));

// Наименование документа держим в заголовке шапки, пока открыта страница.
watch(documentTitle, (title) => desktopStore.setPageTitleOverride(title), {
  immediate: true,
});

onMounted(() => loadDocument());

// Переход на другой документ (например, из глобального поиска) в том же маршруте
// меняет hash без перемонтирования страницы — перечитываем документ явно.
watch([documentHash, scopeUsername], ([hash, scope], [prevHash, prevScope]) => {
  if (hash && (hash !== prevHash || scope !== prevScope)) {
    void loadDocument();
  }
});

onUnmounted(() => desktopStore.clearPageTitleOverride());
</script>

<style lang="scss" scoped>
/* Липкий бар во всю ширину — отступы несут бар и контент раздельно.
   --p-topbar-sticky-top равен фактической высоте шапки и обнуляется до 0px,
   когда мобильная шапка скрывается при прокрутке (reveal). */
.document-details-page__bar {
  position: sticky;
  top: var(--p-topbar-sticky-top, var(--p-topbar-actual-h, var(--p-topbar-h, 56px)));
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-3, 12px);
  background: var(--p-canvas);
  border-bottom: 1px solid var(--p-line);
  padding: var(--p-3, 12px) var(--p-6, 24px);
  transition: top var(--p-dur-fast, 120ms);
}

.document-details-page__bar-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--p-3, 12px);
}

.document-details-page__content {
  padding: var(--p-6, 24px);
}

@media (max-width: 768px) {
  .document-details-page__bar {
    padding: var(--p-3, 12px) var(--p-4, 16px);
  }
  .document-details-page__content {
    padding: var(--p-4, 16px);
  }
}

@media (max-width: 600px) {
  .document-details-page__bar {
    flex-direction: column;
    align-items: stretch;
    gap: var(--p-2, 8px);
  }
  .document-details-page__bar-actions {
    width: 100%;
    justify-content: space-between;
  }
}

.document-back {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1, 4px);
  padding: 0;
  border: none;
  background: transparent;
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
  cursor: pointer;
  transition: color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.document-back:hover {
  color: var(--p-ink);
}
</style>
