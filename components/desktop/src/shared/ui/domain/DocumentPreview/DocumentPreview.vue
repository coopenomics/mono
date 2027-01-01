<template lang="pug">
.document-preview(:style='containerStyle')
  template(v-if='error')
    BaseBanner.document-preview__banner(variant='neg')
      strong {{ $t('ui.documentPreview.loadErrorText') }}
      |  {{ error }}
  template(v-else-if='loading')
    .document-preview__loading
      q-spinner(color='primary' size='28px')
      span.document-preview__loading-text {{ $t('ui.documentPreview.loadingText') }}
  template(v-else)
    template(v-if='document.type === "html" && document.html')
      .document-preview__html
        DocumentHtmlReader(:html='document.html', :profile='profile')
    template(v-else-if='document.type === "pdf" && document.url')
      iframe.document-preview__pdf(
        :src='document.url',
        :title='$t(`ui.documentPreview.pdfAltText`)'
      )
    template(v-else)
      .document-preview__slot
        slot
          .document-preview__empty
            q-icon(name='description' size='32px')
            span {{ $t('ui.documentPreview.unsupportedTypeText', { docType: document.type }) }}
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { BaseBanner } from '@coopenomics/ui-kit';
import { DocumentHtmlReader } from 'src/shared/ui/DocumentHtmlReader';
import type { DocumentPreviewProps } from './DocumentPreview.types';

const props = withDefaults(defineProps<DocumentPreviewProps>(), {
  loading: false,
  profile: 'document',
  height: '480px',
});

const containerStyle = computed(() => ({
  minHeight: typeof props.height === 'number' ? `${props.height}px` : props.height,
}));
</script>

<style scoped>
.document-preview {
  position: relative;
  display: flex;
  flex-direction: column;
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  box-shadow: var(--p-shadow-card);
  overflow: hidden;
  color: var(--p-ink);
}

.document-preview__banner {
  margin: var(--p-3, 12px);
}

.document-preview__loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  gap: var(--p-3, 12px);
  padding: var(--p-6, 24px);
  color: var(--p-ink-2);
}

.document-preview__loading-text {
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body-sm, 1.5);
}

.document-preview__html {
  flex: 1 1 auto;
  padding: var(--p-5, 20px);
  overflow: auto;
}

.document-preview__pdf {
  flex: 1 1 auto;
  width: 100%;
  border: none;
  background: var(--p-surface-2);
}

.document-preview__slot {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
}

.document-preview__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--p-2, 8px);
  padding: var(--p-6, 24px);
  color: var(--p-ink-3);
  font-size: var(--p-fs-body-sm, 13px);
}
</style>
