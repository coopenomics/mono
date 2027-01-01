<template lang="pug">
//- Единый канонический рендерер HTML-документов кооператива.
//- Стили шаблона изолируются по `[data-doc-scope]` в слое `@layer doc-template`,
//- канон `.doc-canon` задаёт единую типографику и тему, а инлайн-атрибуты
//- выравнивания и прижатых шапок (`style="text-align: right; margin: 0"`)
//- естественным образом сохраняют приоритет по спецификации CSS.
// eslint-disable-next-line vue/no-v-html
.doc-canon(v-html='renderedHtml', :data-doc-scope='scope')
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import type { PropType } from 'vue';
import DOMPurify from 'dompurify';
import { sanitizeDocumentHtml, scopeDocumentStyles } from 'src/shared/lib/utils';

const props = defineProps({
  html: {
    type: String,
    required: true,
  },
  /**
   * `document` (по умолчанию) — документ со своей вёрсткой: сохраняем `<style>`
   * в изолированном `@layer doc-template`, таблицы и инлайн-выравнивание.
   * `strict` — обычный HTML-фрагмент без `<style>`.
   */
  profile: {
    type: String as PropType<'strict' | 'document'>,
    default: 'document',
  },
});

const scope = useId();

const renderedHtml = computed(() =>
  props.profile === 'document'
    ? scopeDocumentStyles(sanitizeDocumentHtml(props.html), scope)
    : DOMPurify.sanitize(props.html),
);
</script>

<style scoped>
.doc-canon {
  font-family: var(--p-sans, inherit);
  font-size: var(--p-fs-body, 14px);
  line-height: 1.6;
  color: var(--p-ink);
  overflow-wrap: anywhere;
  word-break: normal;
  overflow-x: auto;
}

.doc-canon :deep(.digital-document) {
  padding: 0;
  margin: 0;
  white-space: pre-wrap;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
  color: inherit;
}

/* Спокойная единая шкала заголовков документа (без прыжков в 3rem/2rem
   и без конфликта с Quasar text-h* классами из шаблонов). */
.doc-canon :deep(h1),
.doc-canon :deep(.text-h1),
.doc-canon :deep(.text-h2),
.doc-canon :deep(.text-h3) {
  font-family: inherit;
  font-size: 18px;
  line-height: 1.35;
  letter-spacing: -0.015em;
  font-weight: 600;
  color: var(--p-ink);
  margin: var(--p-5, 20px) 0 var(--p-3, 12px);
}
.doc-canon :deep(h1),
.doc-canon :deep(.header) {
  text-align: center;
}
.doc-canon :deep(.digital-document > h1:first-child),
.doc-canon :deep(> h1:first-child) {
  margin-top: 0;
}

.doc-canon :deep(h2),
.doc-canon :deep(.text-h4) {
  font-family: inherit;
  font-size: 16px;
  line-height: 1.4;
  letter-spacing: -0.01em;
  font-weight: 600;
  color: var(--p-ink);
  margin: var(--p-5, 20px) 0 var(--p-2, 8px);
}

.doc-canon :deep(h3),
.doc-canon :deep(h4),
.doc-canon :deep(h5),
.doc-canon :deep(h6),
.doc-canon :deep(.text-h5),
.doc-canon :deep(.text-h6) {
  font-family: inherit;
  font-size: var(--p-fs-body, 14px);
  line-height: 1.45;
  letter-spacing: 0;
  font-weight: 600;
  color: var(--p-ink);
  margin: var(--p-4, 16px) 0 var(--p-1, 4px);
}

.doc-canon :deep(p) {
  margin: 0 0 10px;
  font-size: var(--p-fs-body, 14px);
  line-height: 1.6;
  color: var(--p-ink);
}
.doc-canon :deep(p:last-child) {
  margin-bottom: 0;
}

.doc-canon :deep(strong),
.doc-canon :deep(b) {
  font-weight: 600;
  color: var(--p-ink);
}

.doc-canon :deep(p.text-right),
.doc-canon :deep(.text-right),
.doc-canon :deep(.approved),
.doc-canon :deep(.meta-right) {
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink-2);
  line-height: 1.45;
}

.doc-canon :deep(ul),
.doc-canon :deep(ol) {
  margin: 0 0 var(--p-3, 12px);
  padding-left: 22px;
  white-space: normal;
}
.doc-canon :deep(li) {
  margin-bottom: var(--p-1, 4px);
}

.doc-canon :deep(hr) {
  border: 0;
  border-top: 1px solid var(--p-line-1);
  margin: var(--p-5, 20px) 0;
}

.doc-canon :deep(a),
.doc-canon :deep(a:visited) {
  color: var(--p-primary);
  text-decoration: none;
  border-bottom: 1px solid var(--p-primary-line);
}
.doc-canon :deep(a:hover) {
  color: var(--p-primary-hover);
  border-bottom-color: var(--p-primary);
}

/* Таблицы документа: единая сетка по теме стола без заливки ячеек
   (слово владельца 11.11.2026), без обрыва слов по буквам (break-all)
   и без принудительной ширины th 30%. */
.doc-canon :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: var(--p-3, 12px) 0 var(--p-4, 16px);
  font-size: var(--p-fs-body-sm, 13px);
  line-height: 1.5;
  white-space: normal;
  table-layout: auto;
}
.doc-canon :deep(th),
.doc-canon :deep(td) {
  padding: var(--p-2, 8px) 10px;
  border: 1px solid var(--p-line-1);
  background: transparent;
  color: var(--p-ink);
  text-align: left;
  vertical-align: top;
  white-space: normal;
  word-break: normal;
  overflow-wrap: anywhere;
}
.doc-canon :deep(th) {
  font-weight: 600;
  color: var(--p-ink-2);
}

.doc-canon :deep(img) {
  max-width: 100%;
  height: auto;
}

@media (max-width: 600px) {
  .doc-canon :deep(h1),
  .doc-canon :deep(.text-h1),
  .doc-canon :deep(.text-h2),
  .doc-canon :deep(.text-h3) {
    font-size: 16px;
  }
  .doc-canon :deep(h2),
  .doc-canon :deep(.text-h4) {
    font-size: 15px;
  }
  .doc-canon :deep(th),
  .doc-canon :deep(td) {
    padding: 6px 8px;
    font-size: 12.5px;
  }
}
</style>
