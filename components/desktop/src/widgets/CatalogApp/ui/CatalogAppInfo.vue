<template lang="pug">
//- Страница приложения из каталога: название, состояние и описание. Факты
//- подписки и версии — в левой колонке, блок CatalogAppFacts (01.12.2026).
.catalog-app-info
  .catalog-app-info__head
    h2.catalog-app-info__title {{ app.title }}
    BaseBadge(v-if='state', :variant='state.variant') {{ state.label }}

  //- Пока идёт установка, описания нет: под названием — только ход установки
  //- (слово владельца 01.12.2026).
  template(v-if='!installing')
    //- Страница приложения — CATALOG.md издателя, как страницы встроенных
    //- приложений ядра; без неё — короткое описание из карточки (487-42).
    AppReadme.catalog-app-info__readme(v-if='about?.catalogMd', :source='about.catalogMd', drop-title)
    p.catalog-app-info__desc(v-else) {{ app.description }}

    //- Шаги после установки — INSTALL.md издателя, когда подписка действует.
    section.catalog-app-info__install(v-if='live && about?.installMd')
      AppReadme(:source='about.installMd', drop-title)

</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { BaseBadge } from '@coopenomics/ui-kit';
import { type CatalogApp, isLiveSubscription } from 'src/entities/CatalogApp';
import { AppReadme } from 'src/shared/ui/AppReadme';
import { catalogAppState } from '../lib/presentation';
import { useCatalogAppAbout } from '../lib/useCatalogAppAbout';

const props = defineProps<{ app: CatalogApp; installing?: boolean }>();

const live = computed(() => isLiveSubscription(props.app.subscription));
const state = computed(() => catalogAppState(props.app));

// О приложении — тексты действующей версии из каталога.
const { about } = useCatalogAppAbout(() => props.app);
</script>

<style scoped lang="scss">
.catalog-app-info__head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-3, 12px);
  margin-bottom: var(--p-4, 16px);
}

.catalog-app-info__title {
  margin: 0;
  font-size: var(--p-fs-h1, 24px);
  font-weight: 700;
  letter-spacing: var(--p-ls-h1, -0.01em);
  color: var(--p-ink);
}

.catalog-app-info__desc {
  margin: 0 0 var(--p-5, 20px);
  font-size: var(--p-fs-body);
  line-height: 1.6;
  color: var(--p-ink-1);
}

.catalog-app-info__readme {
  margin-bottom: var(--p-5, 20px);
}

.catalog-app-info__install {
  margin: 0 0 var(--p-5, 20px);
  padding: var(--p-4, 16px) var(--p-5, 20px);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md, 12px);
}


</style>
