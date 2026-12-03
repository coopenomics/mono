<template lang="pug">
//- Рамка приложения со страницами участка: оболочка участка стоит всегда,
//- шапку рисует только на странице участка — рамка не пересоздаётся.
BranchPageShell(:braname='braname', :enabled='Boolean(braname)')
  slot
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useBranchStore } from 'src/entities/Branch/model';
import { findChairedBranch } from 'src/entities/Branch/lib';
import { useSessionStore } from 'src/entities/Session';
import { FRAME_BRANCH_PARAM, FrameBranchPage, type FramePage } from 'src/widgets/IsolatedAppFrame';
import BranchPageShell from './BranchPageShell.vue';

/**
 * Участок открытой страницы приложения. Страница из реестра участков берёт
 * его из адреса (`:braname`), «Мой участок» — участок пайщика: выбранный для
 * участия в собраниях (braname в аккаунте), а для участков, учреждённых до
 * автопривязки, — тот, где пайщик председатель. Правило перенесено из
 * страницы «Мой участок» стола «Кооперативный участок» один к одному.
 */
const props = defineProps<{ workspace: string; pages: FramePage[] }>();

const route = useRoute();
const session = useSessionStore();
const branchStore = useBranchStore();

const page = computed(() => props.pages.find((item) => `${props.workspace}-${item.name}` === route.name));

const ownBraname = computed(() => {
  const selected = session.currentUserAccount?.participant_account?.braname;
  if (selected) return selected;
  return findChairedBranch(branchStore.publicBranches, session.username)?.braname ?? '';
});

const braname = computed(() => {
  if (page.value?.branch === FrameBranchPage.ROUTE) return String(route.params[FRAME_BRANCH_PARAM] ?? '');
  if (page.value?.branch === FrameBranchPage.OWN) return ownBraname.value;
  return '';
});
</script>
