<template lang="pug">
//- Страница приложения в Markdown — встроенного (README ядра) и приложения
//- каталога (CATALOG.md, INSTALL.md издателя): один вид для обоих путей.
ClientOnly
  template(#default)
    vue-markdown.app-readme(:source='body')
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent } from 'vue';
import { ClientOnly } from 'src/shared/ui/ClientOnly';

// Клиентский компонент для markdown, загружаемый только на клиенте
const VueMarkdown = defineAsyncComponent(() => import('vue-markdown-render').then((mod) => mod.default));

const props = defineProps<{
  source: string;
  /** Снять первый заголовок «# Название»: название уже стоит в шапке страницы. */
  dropTitle?: boolean;
}>();

const body = computed(() => (props.dropTitle ? props.source.replace(/^\s*#\s+[^\n]*\n+/, '') : props.source));
</script>

<style scoped lang="scss">
// Описание приложения — текст для чтения председателем и советом: чуть
// крупнее основного шрифта стола, с воздухом между абзацами и пунктами и
// шириной строки, удобной глазу (замечание владельца 24.11.2026: «всё сжато»)
.app-readme {
  max-width: 72ch;
  color: var(--p-ink-1);
  font-size: var(--p-fs-h3);
  line-height: 1.7;

  :deep(p) {
    margin: 0 0 var(--p-4);
  }
  :deep(ul),
  :deep(ol) {
    margin: 0 0 var(--p-4);
    padding-left: var(--p-5);
  }
  :deep(li) {
    margin-bottom: var(--p-3);
    padding-left: var(--p-1);
  }
  :deep(li::marker) {
    color: var(--p-primary);
  }
  :deep(h2),
  :deep(h3) {
    margin: var(--p-5) 0 var(--p-3);
    font-size: var(--p-fs-h2);
    line-height: var(--p-lh-h2);
    font-weight: 600;
    color: var(--p-ink);
  }
  :deep(strong) {
    font-weight: 600;
    color: var(--p-ink);
  }
  :deep(> :last-child) {
    margin-bottom: 0;
  }
}
</style>
