<template lang="pug">
.data-row(:class='[`data-row--${align}`, { "data-row--mono": mono }]')
  .data-row__label
    | {{ label }}
    //- Значок пояснения рядом с подписью (FieldHelp) — когда смысл строки неочевиден.
    span.data-row__label-append(v-if='$slots["label-append"]')
      slot(name='label-append')
  .data-row__value
    template(v-if='$slots["value-override"]')
      slot(name='value-override')
    template(v-else)
      span.data-row__value-text {{ displayValue }}
    button.data-row__copy(
      v-if='copyable && canCopy',
      type='button',
      :aria-label='lt("uiKit.dataRow.copyValueAriaLabel")',
      @click.stop.prevent='onCopy'
    )
      q-icon(name='content_copy' size='14px')
  .data-row__hint(v-if='hint') {{ hint }}
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { copyToClipboard, Notify } from 'quasar';
import type { DataRowProps } from './DataRow.types';
import { lt } from '@coopenomics/i18n';

const props = withDefaults(defineProps<DataRowProps>(), {
  copyable: false,
  mono: false,
  align: 'horizontal',
});

const emit = defineEmits<{
  copy: [value: string];
}>();

const displayValue = computed((): string => {
  const v = props.value;
  if (v === null || v === undefined || v === '') return '—';
  return String(v);
});

const canCopy = computed((): boolean => {
  const v = props.value;
  return v !== null && v !== undefined && v !== '';
});

async function onCopy(): Promise<void> {
  const text = String(props.value ?? '').trim();
  if (!text) return;
  try {
    await copyToClipboard(text);
    emit('copy', text);
    Notify.create({ type: 'positive', message: lt('uiKit.dataRow.copiedText'), timeout: 1200, position: 'top' });
  } catch {
    Notify.create({ type: 'negative', message: lt('uiKit.dataRow.copyErrorText'), timeout: 2000, position: 'top' });
  }
}
</script>

<style scoped>
.data-row {
  display: grid;
  align-items: baseline;
  row-gap: var(--p-1, 4px);
  column-gap: var(--p-5, 20px);
  padding: var(--p-2, 8px) 0;
  border-bottom: 1px solid var(--p-line);
  color: var(--p-ink);
  font-size: var(--p-fs-body, 14px);
  line-height: var(--p-lh-body, 1.55);
}
.data-row:last-child {
  border-bottom: none;
}

.data-row--horizontal {
  grid-template-columns: minmax(160px, 1fr) 2fr;
}
.data-row--vertical {
  grid-template-columns: 1fr;
}
/* На телефоне горизонтальная пара label|value схлопывается в узкие колонки —
   value-колонка ~150px рвёт длинные mono-значения (публичный ключ) в столбик.
   Стекаем в одну колонку: подпись сверху, значение на всю ширину карточки. */
@media (max-width: 599px) {
  .data-row--horizontal {
    grid-template-columns: 1fr;
  }
}
/* Пара может стоять и в узкой колонке широкого экрана (боковая карточка условий):
   там ширину задаёт контейнер, а не окно. Если предок объявил container-type,
   стекаем так же — подпись сверху, значение под ней. */
@container (max-width: 420px) {
  .data-row--horizontal {
    grid-template-columns: 1fr;
  }
}

/* spread не складывается ни на телефоне, ни в узкой карточке: значение короткое,
   ему хватает места справа, а столбик из пар строк вдвое растягивает карточку. */
.data-row--spread {
  grid-template-columns: minmax(0, 1fr) auto;
}
.data-row--spread .data-row__value {
  justify-content: flex-end;
  text-align: right;
  white-space: nowrap;
  font-feature-settings: 'tnum' 1;
}
.data-row--spread .data-row__hint {
  text-align: left;
}

.data-row__label {
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body-sm, 1.5);
  padding-right: var(--p-2, 8px);
}

/* Значок пояснения отстоит от подписи, а не прижат к последней букве. */
.data-row__label-append {
  display: inline-flex;
  vertical-align: middle;
  margin-left: var(--p-1, 4px);
}

.data-row__value {
  display: inline-flex;
  align-items: center;
  /* Длинное значение (бейдж состояния, имя площадки) в узкой колонке иначе
     выходит за край карточки — переносим на следующую строку целиком. */
  flex-wrap: wrap;
  gap: var(--p-2, 8px);
  min-width: 0;
  color: var(--p-ink);
}

.data-row__value-text {
  min-width: 0;
  /* break-word, а не anywhere: длинный ключ всё равно переносится, но «1 000,00 RUB»
     не рвётся посреди числа — сумма уезжает на следующую строку целиком. */
  overflow-wrap: break-word;
}

.data-row--mono .data-row__value-text {
  font-family: var(--p-mono);
  font-feature-settings: 'tnum' 1;
  font-size: var(--p-fs-mono, 13px);
}

.data-row__copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 0;
  width: 22px;
  height: 22px;
  border: none;
  background: transparent;
  color: var(--p-ink-3);
  border-radius: var(--p-r-xs, 6px);
  cursor: pointer;
  transition: background var(--p-dur-fast, 120ms) var(--p-ease-standard), color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.data-row__copy:hover {
  background: var(--p-line-1);
  color: var(--p-ink-1);
}
.data-row__copy:focus-visible {
  outline: none;
  box-shadow: var(--p-focus-ring);
}

.data-row__hint {
  grid-column: 1 / -1;
  color: var(--p-ink-3);
  font-size: var(--p-fs-meta, 12px);
  line-height: var(--p-lh-meta, 1.4);
}
</style>
