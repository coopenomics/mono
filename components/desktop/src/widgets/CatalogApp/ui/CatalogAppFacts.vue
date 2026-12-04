<template lang="pug">
//- Факты приложения — в левой колонке под кнопками (слово владельца
//- 01.12.2026): стоимость, сроки подписки, издатель и версии. Справа остаются
//- название, описание и права ядра. Пока идёт установка (brief), остаются
//- только версии: стоимость председатель видел при подписке.
.catalog-app-facts
  .catalog-app-facts__rows(v-if='!brief')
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
    DataRow(:label="$t('catalogApp.info.publisher')", :value='catalogAppPublisher(app, about)', align='spread')

  //- Версии: установленная может отставать от каталога — обновление с новыми
  //- правами ждёт согласия председателя.
  .catalog-app-facts__rows(v-if='versions.installed || versions.latest')
    DataRow(
      v-if='versions.installed',
      :label="$t('catalogApp.info.installedVersion')",
      :value='versions.installed',
      align='spread',
      mono
    )
    DataRow(
      v-if='versions.latest',
      :label="$t('catalogApp.info.catalogVersion')",
      :value='versions.latest',
      align='spread',
      mono
    )
    DataRow(v-if='versions.update', :label="$t('catalogApp.info.update')", :value='versions.update', align='spread')
    //- Ход обновления либо кнопка «Обновить сейчас» (04.12.2026).
    CatalogAppUpdate(:app='app', :state='updateState')

  //- Откуда списываются деньги — одним абзацем: на узле кооператива кошелька
  //- нет, он у оператора; без этой фразы председатель искал его здесь.
  p.catalog-app-facts__note(v-if='!brief && app.rubPerMonth > 0') {{ $t('catalogApp.info.billingNote') }}
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { DataRow } from 'src/shared/ui/domain';
import { type CatalogApp, awaitsFirstPayment, isLiveSubscription, runsAfterCancel, useCatalogAppStore } from 'src/entities/CatalogApp';
import { APPS_CATALOG_LIVE, useLiveReload } from 'src/shared/lib/realtime';
import { catalogAppPrice, catalogAppPublisher, catalogAppUpdateState, catalogAppVersions, formatDay } from '../lib/presentation';
import CatalogAppUpdate from './CatalogAppUpdate.vue';

const props = defineProps<{ app: CatalogApp; brief?: boolean }>();

const sub = computed(() => props.app.subscription);
/** Первый месяц ещё не списан: «Оплачено по» не показывается. */
const awaitingPayment = computed(() => awaitsFirstPayment(sub.value));
const live = computed(() => isLiveSubscription(sub.value));
/** Подписка отменена и дорабатывает период: следующего списания нет. */
const cancelled = computed(() => runsAfterCancel(sub.value));
const price = computed(() => catalogAppPrice(props.app));

// «О пакете» загружает страница приложения (CatalogAppInfo); блок читает то
// же хранилище: издатель и действующая версия в каталоге.
const store = useCatalogAppStore();
const about = computed(() => store.aboutOf(props.app.packageId));
const versions = computed(() => catalogAppVersions(props.app, about.value?.version));
const updateState = computed(() => catalogAppUpdateState(props.app, about.value?.version));

// Живое обновление по ленте узла (04.12.2026): оркестратор сообщает каждый шаг
// установки, а установленную версию ядро сверяет опросом оркестратора. Прежде
// страница показывала прежнюю версию до перезахода.
useLiveReload([APPS_CATALOG_LIVE.installProgress, APPS_CATALOG_LIVE.installed], () => store.load());
</script>

<style scoped lang="scss">
.catalog-app-facts {
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
}

.catalog-app-facts__rows {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
  padding-top: var(--p-4, 16px);
  border-top: 1px solid var(--p-line);
}

.catalog-app-facts__note {
  margin: 0;
  font-size: var(--p-fs-body-sm);
  line-height: 1.5;
  color: var(--p-ink-2);
}
</style>
