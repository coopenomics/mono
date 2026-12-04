<template lang="pug">
//- Обновление приложения на странице (слово владельца 04.12.2026): страница
//- показывала «Доступна 0.2.11» без кнопки, пока узел уже устанавливал эту
//- версию, а после установки — прежнюю версию до перезахода. Теперь:
//- обновление идёт — шаги установки; ждёт председателя — куда ответить; не
//- удалось — причина и «Повторить сейчас»; новая версия ещё не начата —
//- «Обновить сейчас»: узел обновляет сам, но проверка каталога плановая.
.catalog-app-update(v-if='state && state.kind !== "upToDate"')
  template(v-if='state.kind === "updating"')
    p.catalog-app-update__line(v-if='checking')
      q-spinner.catalog-app-update__spinner(size='14px', color='primary')
      | {{ $t('catalogApp.update.requested') }}
    VerticalStepper(v-else, :steps='steps', :active-key='state.phase', :completed='completedPhases', busy)
    p.catalog-app-update__note {{ $t('catalogApp.update.note') }}

  p.catalog-app-update__note(v-else-if='state.kind === "awaitsConsent"') {{ $t('catalogApp.update.consentNote') }}

  p.catalog-app-update__note(v-else-if='state.kind === "afterEnable"') {{ $t('catalogApp.update.afterEnableNote') }}

  template(v-else)
    BaseBanner(v-if='state.kind === "failed"', variant='warn')
      div {{ installFailureText(state.reason) }}
      div {{ $t('catalogApp.update.failedNote') }}
    p.catalog-app-update__note(v-else) {{ $t('catalogApp.update.autoNote') }}
    BaseButton.full-width(
      variant='secondary',
      type='button',
      :loading='busy',
      :disabled='!canManage || busy',
      @click='update'
    ) {{ state.kind === 'failed' ? $t('catalogApp.update.retry') : $t('catalogApp.update.updateNow') }}
    p.catalog-app-update__note(v-if='!canManage') {{ $t('catalogApp.update.chairmanOnly') }}
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { BaseBanner, BaseButton } from '@coopenomics/ui-kit';
import { VerticalStepper, type StepperStep } from 'src/shared/ui/domain';
import { FailAlert } from 'src/shared/api/alerts';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { type CatalogApp, useCatalogAppStore } from 'src/entities/CatalogApp';
import { type CatalogAppUpdateState, installFailureText, installPhaseLabel, installPhaseSteps } from '../lib/presentation';

const props = defineProps<{ app: CatalogApp; state: CatalogAppUpdateState | null }>();

const store = useCatalogAppStore();
const desktop = useDesktopStore();
// Обновление — по праву `Apps:manage`; совет видит ход, кнопка закрыта.
const canManage = computed(() => desktop.hasGrant('apps', 'Apps:manage'));
const busy = ref(false);

/** Узел сверяет версию с каталогом по «Обновить»: шагов установки ещё нет. */
const checking = computed(() => props.state?.kind === 'updating' && props.state.phase === Zeus.CatalogAppInstallPhase.CHECK);
const phases = installPhaseSteps();
const steps = computed<StepperStep[]>(() => phases.map((phase) => ({ key: phase, label: installPhaseLabel(phase) })));
const completedPhases = computed(() => {
  const state = props.state;
  if (state?.kind !== 'updating') return [];
  const at = phases.indexOf(state.phase);
  return at > 0 ? phases.slice(0, at) : [];
});

async function update(): Promise<void> {
  busy.value = true;
  try {
    await store.requestUpdate(props.app.packageId);
  } catch (e) {
    FailAlert(e);
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped lang="scss">
.catalog-app-update {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
}

.catalog-app-update__line {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  margin: 0;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-1);
}

.catalog-app-update__note {
  margin: 0;
  font-size: var(--p-fs-body-sm);
  line-height: 1.5;
  color: var(--p-ink-2);
}
</style>
