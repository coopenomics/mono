<template lang="pug">
//- Карточка курса — первое, что видно на странице курса: обложка, что это за
//- курс, в каком он состоянии, главное действие справа и под тонкой линией —
//- числа курса. Одна и та же у администратора и в каталоге ученика.
BaseCard.edu-hero(variant="default")
  q-img.edu-hero__cover(v-if="imageUrl" :src="imageUrl" :ratio="4 / 1" fit="cover" no-spinner)
  .edu-hero__body
    .edu-hero__head
      .edu-hero__text
        //- Строка контекста: откуда пришли и к чему курс относится.
        .edu-hero__subject
          template(v-if="backLabel")
            BackLink(:label="backLabel" @click="emit('back')")
            span(aria-hidden="true") ·
          span {{ courseSectionLabel(section, level, ', ') }}
        h1.edu-hero__title {{ title }}
        .edu-hero__facts(v-if="$slots.facts")
          slot(name="facts")
      .edu-hero__actions(v-if="$slots.actions")
        slot(name="actions")
    .edu-hero__figures(v-if="$slots.default")
      slot
</template>

<script setup lang="ts">
import { BaseCard } from '@coopenomics/ui-kit';
import { courseSectionLabel } from '../../entities/Course';
import { BackLink } from 'src/shared/ui/domain';

defineProps<{
  title: string;
  section: string;
  level: string;
  imageUrl?: string | null;
  /** Подпись возврата к списку; без неё крошка не выводится. */
  backLabel?: string;
}>();
const emit = defineEmits<{ (e: 'back'): void }>();
</script>

<style scoped>
.edu-hero {
  overflow: hidden;
  margin-bottom: var(--p-5);
}
.edu-hero :deep(.base-card__body) {
  padding: 0;
}
.edu-hero__cover {
  border-bottom: 1px solid var(--p-line);
  background: var(--p-surface-2);
}
.edu-hero__body {
  padding: var(--p-6);
}
.edu-hero__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-4) var(--p-6);
  flex-wrap: wrap;
}
.edu-hero__text {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  min-width: 0;
}
.edu-hero__subject {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-1) var(--p-2);
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  color: var(--p-ink-3);
}
.edu-hero__title {
  margin: 0;
  font-size: var(--p-fs-display);
  line-height: var(--p-lh-display);
  letter-spacing: var(--p-ls-display);
  font-weight: 600;
  color: var(--p-ink);
}
.edu-hero__facts {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2) var(--p-3);
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  font-feature-settings: 'tnum' 1;
}
.edu-hero__actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--p-2);
}
/* Числа курса — ряд равных плиток под тонкой линией (CourseFigure):
   подпись сверху, значение под ней; на узком экране плитки переносятся. */
.edu-hero__figures {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: var(--p-4) var(--p-6);
  margin-top: var(--p-5);
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
}
</style>
