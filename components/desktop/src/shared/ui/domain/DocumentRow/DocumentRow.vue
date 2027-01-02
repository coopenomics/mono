<template lang="pug">
.document-row(
  :class='{ "document-row--clickable": clickable, "document-row--flush": flush }',
  :role='clickable ? "button" : undefined',
  :tabindex='clickable ? 0 : undefined',
  @click='onActivate',
  @keydown.enter='onActivate',
  @keydown.space.prevent='onActivate'
)
  .document-row__icon
    q-icon(:name='iconFor(document.type)' size='18px')
  .document-row__body
    .document-row__title-row
      span.document-row__title {{ document.title }}
      BaseBadge(v-if='document.status', :variant='statusVariant') {{ statusLabel }}
    .document-row__meta(v-if='hasMeta')
      span.document-row__meta-item.document-row__date(v-if='document.date') {{ document.date }}
      span.document-row__meta-item.document-row__author(v-if='document.author') {{ document.author }}
      span.document-row__meta-item.document-row__subtitle(v-if='document.subtitle') {{ document.subtitle }}
      span.document-row__meta-item.document-row__desc(v-if='document.description') {{ document.description }}
  .document-row__badge(v-if='document.badge')
    BaseBadge(:variant='document.badge.variant ?? "pos"') {{ document.badge.label }}
  .document-row__actions(v-if='$slots.actions', @click.stop)
    slot(name='actions')
  q-icon.document-row__chevron(v-else-if='clickable', name='chevron_right', size='18px')
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { BaseBadge } from '@coopenomics/ui-kit';
import type { DocumentRowProps, DocumentStatus, DocumentType } from './DocumentRow.types';
import { t as i18nT } from 'src/shared/i18n';

const props = withDefaults(defineProps<DocumentRowProps>(), {
  clickable: true,
  flush: false,
});

const emit = defineEmits<{
  open: [];
}>();

const STATUS_VARIANT: Record<DocumentStatus, 'pos' | 'neg' | 'warn' | 'neutral'> = {
  signed: 'pos',
  rejected: 'neg',
  pending: 'warn',
  draft: 'neutral',
};
const STATUS_LABEL: Record<DocumentStatus, string> = {
  signed: i18nT('ui.documentRow.status.signed'),
  rejected: i18nT('ui.documentRow.status.rejected'),
  pending: i18nT('ui.documentRow.status.pending'),
  draft: i18nT('ui.documentRow.status.draft'),
};

const statusVariant = computed(() => props.document.status ? STATUS_VARIANT[props.document.status] : 'neutral');
const statusLabel = computed(() => props.document.status ? STATUS_LABEL[props.document.status] : '');

const hasMeta = computed((): boolean => {
  const d = props.document;
  return Boolean(d.date || d.author || d.subtitle || d.description);
});

function iconFor(t: DocumentType): string {
  switch (t) {
    case 'protocol': return 'gavel';
    case 'package': return 'folder_open';
    case 'document': return 'description';
    case 'pdf': return 'description';
    case 'docx': return 'description';
    case 'html': return 'article';
    case 'txt': return 'article';
    case 'image': return 'image';
  }
}

function onActivate(): void {
  if (props.clickable) emit('open');
}
</script>

<style scoped>
.document-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  grid-template-areas: 'icon body badge actions';
  align-items: center;
  gap: var(--p-3, 12px);
  padding: var(--p-3, 12px) var(--p-4, 16px);
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  box-shadow: var(--p-shadow-card);
  color: var(--p-ink);
  font-size: var(--p-fs-body, 14px);
  line-height: var(--p-lh-body, 1.55);
  transition: background var(--p-dur-fast, 120ms) var(--p-ease-standard), border-color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}

.document-row--clickable {
  cursor: pointer;
}
.document-row--clickable:hover {
  background: var(--p-surface-2);
  border-color: var(--p-line-2);
}
.document-row--clickable:hover .document-row__chevron {
  color: var(--p-ink-1);
  transform: translateX(2px);
}
.document-row--clickable:focus-visible {
  outline: none;
  box-shadow: var(--p-focus-ring);
}

.document-row--flush {
  background: transparent;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  padding: var(--p-3, 12px) var(--p-5, 20px);
}
.document-row--flush.document-row--clickable:hover {
  background: var(--p-surface-2);
}

.document-row__icon {
  grid-area: icon;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: var(--p-ink-3);
}

.document-row__body {
  grid-area: body;
  min-width: 0;
}

.document-row__title-row {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  flex-wrap: wrap;
}

.document-row__title {
  font-weight: 600;
  color: var(--p-ink);
  overflow-wrap: anywhere;
}

.document-row__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-1, 4px) 0;
  margin-top: var(--p-1, 4px);
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body-sm, 1.5);
}

.document-row__meta-item {
  display: inline-flex;
  align-items: center;
}

.document-row__meta-item:not(:first-child)::before {
  content: '·';
  margin: 0 var(--p-2, 8px);
  color: var(--p-ink-3);
}

.document-row__date {
  font-variant-numeric: tabular-nums;
}

.document-row__subtitle {
  color: var(--p-ink-1);
}

.document-row__badge {
  grid-area: badge;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

.document-row__actions {
  grid-area: actions;
  display: inline-flex;
  align-items: center;
  gap: var(--p-2, 8px);
  flex-shrink: 0;
}

.document-row__chevron {
  grid-area: actions;
  color: var(--p-ink-3);
  transition: color var(--p-dur-fast, 120ms) var(--p-ease-standard), transform var(--p-dur-fast, 120ms) var(--p-ease-standard);
}

@media (max-width: 600px) {
  .document-row,
  .document-row--flush {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'body actions'
      'badge actions';
    align-items: start;
    padding: var(--p-3, 12px) var(--p-4, 16px);
    gap: var(--p-2, 8px) var(--p-3, 12px);
  }

  /* На телефоне декоративная иконка съедала ширину заголовка — убираем её,
     чтобы название документа занимало полную ширину карточки. */
  .document-row__icon {
    display: none;
  }

  .document-row__meta {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    margin-top: var(--p-1, 4px);
  }

  /* Без висячих точек «·» в начале перенесённых строк на узком экране. */
  .document-row__meta-item:not(:first-child)::before {
    content: none;
  }

  .document-row__badge {
    margin-top: var(--p-1, 4px);
  }
}
</style>
