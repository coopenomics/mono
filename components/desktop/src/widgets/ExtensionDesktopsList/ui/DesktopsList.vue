<template lang="pug">
.desktops-list(v-if='desktops && desktops.length > 0')
  .desktops-list__title {{ $t('extensionDesktopsList.desktopsList.title') }}
  .desktops-list__items
    .desktops-list__row(
      v-for='(desktop, index) in desktops',
      :key='desktop.name || index'
    )
      span.desktops-list__ico
        q-icon(:name='desktop.icon || "desktop_windows"', size='16px')
      span.desktops-list__label {{ desktop.title || $t('extensionDesktopsList.desktopsList.untitledFallback') }}
</template>

<script setup lang="ts">
import type { IDesktopConfig } from 'src/entities/Desktop/model/types';

interface Props {
  desktops?: IDesktopConfig[] | null;
}

defineProps<Props>();
</script>

<style scoped lang="scss">
// Единый стиль секций левой колонки: тонкий разделитель сверху без лишней
// серой коробки, как в CatalogAppFacts и CatalogAppRights.
.desktops-list {
  width: 100%;
  margin-top: var(--p-2, 8px);
  padding-top: var(--p-4, 16px);
  border-top: 1px solid var(--p-line);
}

.desktops-list__title {
  font-size: var(--p-fs-eyebrow);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: var(--p-ls-eyebrow);
  color: var(--p-ink-3);
  margin-bottom: var(--p-3, 12px);
}

.desktops-list__items {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
}

.desktops-list__row {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  min-width: 0;
}

.desktops-list__ico {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  border-radius: var(--p-r-sm, 8px);
  background: var(--p-primary-soft);
  color: var(--p-primary);
}

.desktops-list__label {
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  color: var(--p-ink);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
