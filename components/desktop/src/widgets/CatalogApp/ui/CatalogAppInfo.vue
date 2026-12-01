<template lang="pug">
//- Страница приложения из каталога: название, состояние, описание и факты
//- подписки. Те же зоны, что у встроенного расширения, — путь один для всех.
.catalog-app-info
  .catalog-app-info__head
    h2.catalog-app-info__title {{ app.title }}
    BaseBadge(v-if='state', :variant='state.variant') {{ state.label }}

  //- Страница приложения — CATALOG.md издателя, как страницы встроенных
  //- приложений ядра; без неё — короткое описание из карточки (487-42).
  AppReadme.catalog-app-info__readme(v-if='about?.catalogMd', :source='about.catalogMd', drop-title)
  p.catalog-app-info__desc(v-else) {{ app.description }}

  //- Шаги после установки — INSTALL.md издателя, когда подписка действует.
  section.catalog-app-info__install(v-if='live && about?.installMd')
    AppReadme(:source='about.installMd', drop-title)

  //- Краткий вид — пока идёт установка: стоимость и сроки оплаты председатель
  //- уже видел на экране подписки, на странице остаётся ход установки.
  .catalog-app-info__facts(v-if='!brief')
    DataRow(:label="$t('catalogApp.info.price')", :value='price', align='spread')
    DataRow(
      v-if='!live && app.trialDays > 0',
      :label="$t('catalogApp.info.trial')",
      :value="$t('catalogApp.info.trialDays', { days: app.trialDays })",
      align='spread'
    )
    DataRow(
      v-if='sub && sub.isTrial',
      :label="$t('catalogApp.info.trialEnds')",
      :value='formatDay(sub.trialEndsAt)',
      align='spread'
    )
    DataRow(
      v-if='sub && !sub.isTrial && live && !awaitingPayment',
      :label="$t('catalogApp.info.paidUntil')",
      :value='formatDay(sub.expiresAt)',
      align='spread'
    )
    DataRow(
      v-if='sub && live && sub.nextPaymentDue && !cancelled',
      :label="$t('catalogApp.info.nextCharge')",
      :value='formatDay(sub.nextPaymentDue)',
      align='spread'
    )
    DataRow(:label="$t('catalogApp.info.publisher')", :value='about?.publisher || app.publisher', align='spread')
    DataRow(
      v-if='app.lastActiveVersion',
      :label="$t('catalogApp.info.version')",
      :value='app.lastActiveVersion',
      align='spread',
      mono
    )

  //- Откуда списываются деньги — одним абзацем: на узле кооператива кошелька
  //- нет, он у оператора; без этой фразы председатель искал его здесь.
  p.catalog-app-info__note(v-if='!brief && app.rubPerMonth > 0') {{ $t('catalogApp.info.billingNote') }}
</template>

<script lang="ts" setup>
import { computed, onMounted, watch } from 'vue';
import { BaseBadge } from '@coopenomics/ui-kit';
import { DataRow } from 'src/shared/ui/domain';
import { type CatalogApp, awaitsFirstPayment, isLiveSubscription, runsAfterCancel, useCatalogAppStore } from 'src/entities/CatalogApp';
import { AppReadme } from 'src/shared/ui/AppReadme';
import { APPS_CATALOG_LIVE, useLiveReload } from 'src/shared/lib/realtime';
import { catalogAppPrice, catalogAppState, formatDay } from '../lib/presentation';

const props = defineProps<{ app: CatalogApp; brief?: boolean }>();

const sub = computed(() => props.app.subscription);
/** Первый месяц ещё не списан: «Оплачено по» не показывается. */
const awaitingPayment = computed(() => awaitsFirstPayment(sub.value));
const live = computed(() => isLiveSubscription(sub.value));
/** Подписка отменена и дорабатывает период: следующего списания нет. */
const cancelled = computed(() => runsAfterCancel(sub.value));
const price = computed(() => catalogAppPrice(props.app));
const state = computed(() => catalogAppState(props.app));

// О приложении — тексты действующей версии из каталога. Каталог не ответил —
// страница остаётся с коротким описанием, без отказа.
const store = useCatalogAppStore();
const about = computed(() => store.aboutOf(props.app.packageId));
async function loadAbout(): Promise<void> {
  try {
    await store.loadAbout(props.app.packageId);
  } catch (error) {
    // Короткое описание из карточки остаётся на странице; причина — в консоли
    // (журнал стола), иначе отказ не виден никому.
    // i18n-ignore: диагностика страницы приложения, пишется в консоль
    console.warn('[catalog-app] о приложении не загружено:', error);
  }
}
// Живое обновление по ленте узла: пакеты каталога изменились — новая версия
// могла принести другие тексты.
useLiveReload([APPS_CATALOG_LIVE.packages], loadAbout);
onMounted(loadAbout);
watch(() => [props.app.packageId, props.app.lastActiveVersion], loadAbout);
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

.catalog-app-info__facts {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
  padding: var(--p-4, 16px) 0;
  border-top: 1px solid var(--p-line);
  border-bottom: 1px solid var(--p-line);
}

.catalog-app-info__note {
  margin: var(--p-4, 16px) 0 0;
  font-size: var(--p-fs-body-sm);
  line-height: 1.5;
  color: var(--p-ink-2);
}
</style>
