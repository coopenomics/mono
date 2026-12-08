<template lang="pug">
//- Страница кооперативного участка (вариант А, решение владельца 03.12.2026).
//- Зоны: вкладки — «что показать»; содержимое вкладки. Вкладка «Участок» —
//- слот: рамка приложения «Кооперативный участок». Строку роли «кто я этому
//- участку» рисует само приложение в рамке (слово владельца 08.12.2026): над
//- рамкой она смещала окна приложения вниз относительно экрана.
//- Страница Quasar — сама оболочка: она занимает экран под шапкой, рамка —
//- остаток под строкой роли и вкладками, страница стола за край не выходит.
q-page.branch-page
  template(v-if='enabled')
    //- Полоса видна, только когда участок вовлечён хотя бы в одно приложение:
    //- одинокая вкладка «Участок» ничего не переключает.
    PageTabs(
      v-if='appTabs.length',
      :tabs='tabs',
      :active-key='activeKey',
      @select='onSelectTab'
    )

  //- Контейнер слота не пересоздаётся: рамка приложения в нём живёт при
  //- переходах между страницами и при выборе другой вкладки.
  .branch-page__frame(v-show='!activeAppTab')
    slot

  .branch-page__tab(v-if='activeAppTab')
    component(
      :is='activeAppTab.component',
      :key='activeAppTab.id',
      :braname='braname'
    )
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { BranchContract, SovietContract } from 'cooptypes';
import { useBranchStore } from 'src/entities/Branch/model';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { useSystemStore } from 'src/entities/System/model';
import { getBranchTabs, type BranchTabEntry } from 'src/shared/lib/branch-tabs';
import { liveTable, useLiveReload, type ChainTableRef } from 'src/shared/lib/realtime';
import { PageTabs } from '@coopenomics/ui-kit';
import type { PageTab } from '@coopenomics/ui-kit';
import { t } from 'src/shared/i18n';

/**
 * Страница кооперативного участка: вкладка «Участок» и вкладки приложений,
 * в которые участок вовлечён.
 *
 * Границы. Вкладки приложений берутся из общего реестра (`shared/lib/branch-tabs`):
 * о Столе заказов и других приложениях страница ничего не знает. Вкладка
 * показывается при двух условиях: приложение установлено в кооперативе и само
 * подтвердило, что участок в нём участвует. Содержимое вкладки «Участок»
 * рисует приложение «Кооперативный участок» в своей рамке.
 *
 * `enabled = false` — страница не участка либо участок не найден: оболочка
 * показывает только слот, рамка приложения остаётся на месте.
 */
const props = defineProps<{ braname: string; enabled: boolean }>();

/** Ключ вкладки «Участок»; у вкладки приложения ключ — её `id` из реестра. */
const BRANCH_TAB = 'branch';

/**
 * Таблицы ленты участков и прикрепления пайщиков к участку: по ним стол
 * находит участок пайщика для страницы «Мой участок».
 */
const BRANCH_LIVE_TABLES: ChainTableRef[] = [
  liveTable(BranchContract, BranchContract.Tables.Branches),
  liveTable(SovietContract, SovietContract.Tables.Participants),
];

const route = useRoute();
const router = useRouter();
const branchStore = useBranchStore();
const desktop = useDesktopStore();
const system = useSystemStore();

// Приложение установлено в кооперативе, если сервер отдал хотя бы один его стол.
const installedExtensions = computed(() => new Set(desktop.workspaceMenus.map((menu) => menu.extensionName)));
const candidateTabs = computed(() => getBranchTabs().filter((tab) => installedExtensions.value.has(tab.extension)));

/** Ответы приложений «участок вовлечён» по ключу вкладки. */
const involved = ref<Record<string, boolean>>({});
const appTabs = computed(() => (props.enabled ? candidateTabs.value.filter((tab) => involved.value[tab.id]) : []));

async function resolveTabs(): Promise<void> {
  const braname = props.braname;
  if (!braname || !props.enabled) return;
  const answers = await Promise.all(
    candidateTabs.value.map(async (tab): Promise<[string, boolean]> => {
      try {
        return [tab.id, await tab.isInvolved(braname)];
      } catch (e) {
        // Отказ приложения (нет права, приложение не подключено пайщику) — вкладки нет, страница участка цела.
        console.warn(`[branch-page] вкладка участка «${tab.id}» не подтвердила участие`, e);
        return [tab.id, false];
      }
    }),
  );
  // Ответ по прежнему участку после перехода на другой не применяется.
  if (braname === props.braname) involved.value = Object.fromEntries(answers);
}

const tabs = computed<PageTab[]>(() => [
  { key: BRANCH_TAB, label: t('branchPage.branchTabLabel'), icon: 'home_work' },
  ...appTabs.value.map((tab) => ({ key: tab.id, label: tab.label, icon: tab.icon })),
]);

// Вкладка — в адресе (?tab=): ссылка открывает ту же вкладку. Незнакомый ключ
// и вкладка невовлечённого участка открывают «Участок».
const activeAppTab = computed<BranchTabEntry | undefined>(() =>
  appTabs.value.find((tab) => tab.id === String(route.query.tab ?? '')),
);
const activeKey = computed(() => activeAppTab.value?.id ?? BRANCH_TAB);

function onSelectTab(tab: PageTab): void {
  const query = { ...route.query };
  if (tab.key === BRANCH_TAB) delete query.tab;
  else query.tab = tab.key;
  void router.replace({ query });
}

// Таблицы ленты: участки и прикрепление пайщиков и то, что
// объявили вкладки приложений, — без повторов.
function liveTables(): ChainTableRef[] {
  const refs = new Map<string, ChainTableRef>();
  [...BRANCH_LIVE_TABLES, ...candidateTabs.value.flatMap((tab) => tab.liveTables ?? [])].forEach((ref) =>
    refs.set(`${ref.code}:${ref.table}`, ref),
  );
  return [...refs.values()];
}

/** Участки для страницы «Мой участок»; вкладки перечитываются вместе с ними. */
async function reload(): Promise<void> {
  if (!props.enabled) return;
  await branchStore
    .loadPublicBranches({ coopname: system.info.coopname })
    .catch((e) => console.warn('[branch-page] участки не прочитаны', e));
  await resolveTabs();
}

// Вовлечённость живёт по ленте: участок подключили как пункт выдачи — вкладка показывается без перезагрузки.
useLiveReload(liveTables(), reload);

watch(() => [props.braname, props.enabled], reload);
// Столы сервер отдаёт после входа: набор приложений мог измениться с момента открытия страницы.
// Сравнение — по составу кандидатов: пересчёт списка столов без смены состава запросов не даёт.
watch(() => candidateTabs.value.map((tab) => tab.id).join(','), resolveTabs);

onMounted(reload);
</script>

<style scoped>
.branch-page {
  display: flex;
  flex-direction: column;
}

.branch-page__frame {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.branch-page__tab {
  padding: var(--p-4);
}
</style>
