<template lang="pug">
.doc-pack-signer
  //- Полноэкранный белый лоадер подготовки документов
  .doc-pack-signer__loading(v-if='loading')
    q-spinner(color='primary', size='28px')
    span.doc-pack-signer__loading-text(v-if='loadingText') {{ loadingText }}

  //- Основной split-интерфейс подписания пакета документов
  .doc-pack-signer__workspace(v-else-if='documents.length > 0')
    aside.doc-pack-signer__sidebar
      .doc-pack-signer__head(v-if='eyebrow || title || subtitle')
        .doc-pack-signer__eyebrow(v-if='eyebrow') {{ eyebrow }}
        h1.doc-pack-signer__title(v-if='title') {{ title }}
        p.doc-pack-signer__subtitle(v-if='subtitle') {{ subtitle }}

      .doc-pack-signer__list
        .doc-pack-signer__list-caption
          span {{ listCaption }}
          span.doc-pack-signer__progress {{ viewedCount }} из {{ documents.length }}

        .doc-pack-signer__nav
          button.doc-pack-signer__item(
            v-for='(doc, idx) in documents',
            :key='doc.key',
            type='button',
            :class='{ "doc-pack-signer__item--active": idx === activeIndex, "doc-pack-signer__item--viewed": idx !== activeIndex && viewedKeys.has(doc.key) }',
            @click='selectDocument(idx)'
          )
            span.doc-pack-signer__num
              q-icon(
                v-if='idx !== activeIndex && viewedKeys.has(doc.key)',
                name='check',
                size='13px'
              )
              template(v-else) {{ idx + 1 }}
            span.doc-pack-signer__item-title {{ doc.title }}

      .doc-pack-signer__foot.doc-pack-signer__foot--desktop
        .doc-pack-signer__foot-note(v-if='resolvedFooterNote') {{ resolvedFooterNote }}
        BaseButton.full-width(
          variant='primary',
          size='md',
          :loading='submitting',
          :disabled='disabled || submitting',
          @click='emit("submit")'
        )
          template(#icon-left)
            q-icon(:name='submitIcon', size='18px')
          | {{ submitLabel }}

    section.doc-pack-signer__viewer(v-if='activeDocument')
      .doc-pack-signer__bar
        .doc-pack-signer__meta
          span.doc-pack-signer__counter Документ {{ activeIndex + 1 }} из {{ documents.length }}
          span.doc-pack-signer__doc-title {{ activeDocument.title }}

        .doc-pack-signer__pager(v-if='documents.length > 1')
          BaseButton(
            variant='ghost',
            size='sm',
            :disabled='activeIndex === 0',
            @click='selectDocument(activeIndex - 1)'
          )
            template(#icon-left)
              q-icon(name='arrow_back', size='16px')
            | Назад
          BaseButton(
            variant='ghost',
            size='sm',
            :disabled='activeIndex >= documents.length - 1',
            @click='selectDocument(activeIndex + 1)'
          )
            | Далее
            template(#icon-right)
              q-icon(name='arrow_forward', size='16px')

      .doc-pack-signer__scroll(ref='viewerScrollRef')
        .doc-pack-signer__sheet
          slot(
            name='document',
            :document='activeDocument',
            :index='activeIndex'
          )
            //- Фолбэк, если слот #document не передан
            .doc-pack-signer__html(v-if='activeDocument.html', v-html='activeDocument.html')

    .doc-pack-signer__mobile-foot
      span.doc-pack-signer__mobile-count Документов: {{ documents.length }}
      BaseButton(
        variant='primary',
        size='md',
        :loading='submitting',
        :disabled='disabled || submitting',
        @click='emit("submit")'
      )
        template(#icon-left)
          q-icon(:name='submitIcon', size='18px')
        | {{ submitLabel }}

  slot(v-else, name='empty')
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { BaseButton } from '../../base';
import type { DocumentPackItem, DocumentPackSignerProps } from './DocumentPackSigner.types';

const props = withDefaults(defineProps<DocumentPackSignerProps>(), {
  eyebrow: '',
  title: '',
  subtitle: '',
  listCaption: 'Документы в пакете',
  submitLabel: 'Подписать и отправить',
  submitIcon: 'draw',
  footerNote: '',
  loading: false,
  loadingText: 'Готовим документы…',
  submitting: false,
  disabled: false,
});

const emit = defineEmits<{
  submit: [];
  select: [document: DocumentPackItem, index: number];
}>();

const activeIndex = ref(0);
const viewedKeys = ref<Set<string>>(new Set());
const viewerScrollRef = ref<HTMLElement | null>(null);

const activeDocument = computed(() => props.documents[activeIndex.value] ?? props.documents[0] ?? null);
const viewedCount = computed(() => props.documents.filter((d) => viewedKeys.value.has(d.key)).length);
const resolvedFooterNote = computed(
  () => props.footerNote || `Электронная подпись применится ко всем документам пакета (${props.documents.length}).`,
);

function markViewed(key?: string): void {
  if (!key || viewedKeys.value.has(key)) return;
  const next = new Set(viewedKeys.value);
  next.add(key);
  viewedKeys.value = next;
}

watch(
  () => props.documents,
  (list) => {
    if (!list.length) return;
    if (activeIndex.value >= list.length) activeIndex.value = 0;
    markViewed(list[activeIndex.value]?.key);
  },
  { immediate: true },
);

function selectDocument(index: number): void {
  if (index < 0 || index >= props.documents.length) return;
  activeIndex.value = index;
  const doc = props.documents[index];
  if (doc) {
    markViewed(doc.key);
    emit('select', doc, index);
  }
  nextTick(() => {
    if (viewerScrollRef.value) viewerScrollRef.value.scrollTop = 0;
  });
}
</script>

<style lang="scss" scoped>
.doc-pack-signer {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--p-canvas);
}

.doc-pack-signer__loading {
  flex: 1;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--p-3);
  padding: var(--p-6);
  color: var(--p-ink-2);
  background: var(--p-surface);
}

.doc-pack-signer__loading-text {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
}

.doc-pack-signer__workspace {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.doc-pack-signer__sidebar {
  width: 336px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--p-surface);
  border-right: 1px solid var(--p-line);
  min-height: 0;
}

.doc-pack-signer__head {
  padding: 20px 20px 16px;
  border-bottom: 1px solid var(--p-line);
}

.doc-pack-signer__eyebrow {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--p-ink-3);
  margin-bottom: 6px;
}

.doc-pack-signer__title {
  margin: 0 0 6px;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--p-ink-1);
}

.doc-pack-signer__subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--p-ink-3);
}

.doc-pack-signer__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.doc-pack-signer__list-caption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--p-ink-3);
}

.doc-pack-signer__progress {
  font-weight: 500;
  text-transform: none;
  letter-spacing: 0;
}

.doc-pack-signer__nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.doc-pack-signer__item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 10px;
  border: 1px solid transparent;
  border-radius: var(--p-r-md);
  background: transparent;
  color: var(--p-ink-2);
  font-size: 13px;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;

  &:hover {
    background: var(--p-surface-2);
    color: var(--p-ink-1);
  }

  &--active {
    background: var(--p-surface-2);
    border-color: var(--p-line);
    color: var(--p-ink-1);

    .doc-pack-signer__num {
      background: var(--p-primary);
      border-color: var(--p-primary);
      color: #fff;
    }
  }

  &--viewed {
    .doc-pack-signer__num {
      background: color-mix(in srgb, var(--q-positive) 14%, transparent);
      border-color: color-mix(in srgb, var(--q-positive) 40%, transparent);
      color: var(--q-positive);
    }
  }
}

.doc-pack-signer__num {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1px solid var(--p-line);
  background: var(--p-surface);
  color: var(--p-ink-3);
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.doc-pack-signer__item-title {
  flex: 1;
  min-width: 0;
}

.doc-pack-signer__foot {
  padding: 16px 20px;
  border-top: 1px solid var(--p-line);
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--p-surface);
}

.doc-pack-signer__foot-note {
  font-size: 12px;
  line-height: 1.4;
  color: var(--p-ink-3);
}

.doc-pack-signer__viewer {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--p-canvas);
}

.doc-pack-signer__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 24px;
  background: var(--p-surface);
  border-bottom: 1px solid var(--p-line);
  flex-shrink: 0;
}

.doc-pack-signer__meta {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.doc-pack-signer__counter {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  color: var(--p-ink-3);
}

.doc-pack-signer__doc-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--p-ink-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.doc-pack-signer__pager {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.doc-pack-signer__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px;
}

.doc-pack-signer__sheet {
  max-width: 780px;
  margin: 0 auto;
  padding: 36px 44px;
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.04);
  color: var(--p-ink);
}

.doc-pack-signer__mobile-foot {
  display: none;
}

@media (max-width: 839px) {
  .doc-pack-signer__workspace {
    flex-direction: column;
  }

  .doc-pack-signer__sidebar {
    width: 100%;
    border-right: none;
    border-bottom: 1px solid var(--p-line);
    flex-shrink: 0;
  }

  .doc-pack-signer__head {
    padding: 14px 16px 10px;
    border-bottom: none;
  }

  .doc-pack-signer__eyebrow,
  .doc-pack-signer__subtitle,
  .doc-pack-signer__list-caption,
  .doc-pack-signer__foot--desktop {
    display: none;
  }

  .doc-pack-signer__title {
    margin: 0;
    font-size: 15px;
  }

  .doc-pack-signer__list {
    padding: 0 12px 12px;
    overflow-y: visible;
  }

  .doc-pack-signer__nav {
    flex-direction: row;
    overflow-x: auto;
    gap: 6px;
    padding-bottom: 2px;
  }

  .doc-pack-signer__item {
    width: auto;
    flex-shrink: 0;
    align-items: center;
    padding: 6px 10px;
    gap: 6px;
    border-color: var(--p-line);
  }

  .doc-pack-signer__item-title {
    white-space: nowrap;
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .doc-pack-signer__bar {
    padding: 8px 16px;
  }

  .doc-pack-signer__doc-title {
    display: none;
  }

  .doc-pack-signer__scroll {
    padding: 12px;
  }

  .doc-pack-signer__sheet {
    padding: 20px 16px;
  }

  .doc-pack-signer__mobile-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    background: var(--p-surface);
    border-top: 1px solid var(--p-line);
    flex-shrink: 0;
  }

  .doc-pack-signer__mobile-count {
    font-size: 12px;
    color: var(--p-ink-3);
  }
}
</style>
