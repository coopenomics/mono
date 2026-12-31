<template lang="pug">
BaseDialog(
  v-model='dialogOpen',
  size='lg',
  :title='$t("federation.wizard.title")',
  :close-on-backdrop='false'
)
  .federation-wizard
    .federation-wizard__steps
      .federation-wizard__step(
        v-for='item in stepItems',
        :key='item.step',
        :class='{ "federation-wizard__step--active": step === item.step, "federation-wizard__step--done": step > item.step }'
      )
        span.federation-wizard__step-num {{ item.step }}
        span.federation-wizard__step-title {{ item.title }}

    //- Шаг 1: поиск узла по домену и режиму манифеста
    .federation-wizard__body(v-if='step === 1')
      BaseInput(
        v-model='domainOrUrl',
        :label='$t("federation.wizard.domainLabel")',
        :placeholder='$t("federation.wizard.domainPlaceholder")',
        :hint='$t("federation.wizard.domainHint")',
        stack-label,
        required
      )
      BaseSelect(
        v-model='manifestMode',
        :options='manifestModeOptions',
        :label='$t("federation.wizard.manifestModeLabel")'
      )
      BaseInput(
        v-if='manifestMode === Zeus.IntercoopManifestMode.PINNED_CUSTOM',
        v-model='customManifestHash',
        mono,
        :label='$t("federation.wizard.customHashLabel")',
        :placeholder='$t("federation.wizard.customHashPlaceholder")',
        stack-label,
        required
      )

    //- Шаг 2: результаты аттестации Уровня 1 и взаимного членства
    .federation-wizard__body(v-else-if='step === 2 && discovered')
      BaseBanner(:variant='discovered.level1Attested ? "pos" : "neg"')
        span {{ discovered.level1Attested ? $t("federation.wizard.attestationOk") : $t("federation.wizard.attestationFailed") }}
        span.q-ml-xs(v-if='discovered.attestationReasonCode')
          | ({{ $t('federation.wizard.attestationReason', { code: discovered.attestationReasonCode }) }})

      BaseBanner(:variant='discovered.mutualMembership ? "pos" : "warn"')
        | {{ discovered.mutualMembership ? $t('federation.wizard.membershipOk') : $t('federation.wizard.membershipMissing') }}

      .federation-wizard__rows
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.peerAccount")',
          :value='discovered.organization?.shortName ? `${discovered.organization.shortName} (${discovered.account})` : discovered.account'
        )
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.peerChain")',
          :value='shortHash(discovered.chainId)',
          mono
        )
        DataRow(
          align='vertical',
          :label='$t("federation.linksPage.field.endpoint")',
          :value='discovered.endpointUrl',
          mono
        )
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.protocol")',
          :value='`v${discovered.protocolMin}–v${discovered.protocolMax}`',
          mono
        )
        DataRow(
          align='spread',
          :label='$t("federation.wizard.peerMemberLocally")',
          :value='discovered.peerIsMemberLocally ? $t("federation.common.yes") : $t("federation.common.no")'
        )
        DataRow(
          align='spread',
          :label='$t("federation.wizard.localMemberAtPeer")',
          :value='discovered.localIsMemberAtPeer ? $t("federation.common.yes") : $t("federation.common.no")'
        )
        DataRow(
          align='spread',
          :label='$t("federation.wizard.sameChain")',
          :value='discovered.sameChain ? $t("federation.common.yes") : $t("federation.common.no")'
        )

    //- Шаг 3: валюта, лимит открытого сальдо и вынесение на Совет
    .federation-wizard__body(v-else-if='step === 3 && discovered')
      BaseBanner(variant='info') {{ $t('federation.wizard.councilNote') }}

      .row.q-col-gutter-md
        .col-12.col-sm-5
          BaseInput(
            v-model='accountingUnit',
            mono,
            :label='$t("federation.wizard.unitLabel")',
            :placeholder='$t("federation.wizard.unitPlaceholder")',
            :hint='$t("federation.wizard.unitHint")',
            stack-label,
            required
          )
        .col-12.col-sm-7
          BaseInput(
            v-model='openBalanceLimitAmount',
            mono,
            :label='$t("federation.wizard.limitLabel")',
            :placeholder='$t("federation.wizard.limitPlaceholder")',
            :hint='$t("federation.wizard.limitHint")',
            stack-label,
            required
          )

      BaseInput(
        v-model='statementDocHash',
        mono,
        :label='$t("federation.wizard.statementHashLabel")',
        :placeholder='$t("federation.wizard.statementHashPlaceholder")',
        stack-label
      )

    //- Шаг 4: Уровень 2 — подключение приложений и оферта ЦПП
    .federation-wizard__body(v-else-if='step === 4')
      BaseBanner(:variant='createdLinkActive ? "pos" : "info"') {{ $t('federation.wizard.enableAppIntro') }}

      DataRow(
        v-if='createdEdgeKey',
        align='spread',
        :label='$t("federation.graphPage.field.edgeKey")',
        :value='shortHash(createdEdgeKey)',
        mono
      )

      template(v-if='createdLinkActive')
        BaseSelect(
          v-if='discoveredAppOptions.length',
          v-model='selectedApp',
          :options='discoveredAppOptions',
          :label='$t("federation.wizard.appCodeLabel")',
          creatable
        )
        BaseInput(
          v-else,
          v-model='selectedApp',
          mono,
          :label='$t("federation.wizard.appCodeLabel")',
          :placeholder='$t("federation.governance.appPlaceholder")',
          stack-label
        )

        .row.q-col-gutter-md
          .col-12.col-sm-4
            BaseInput(
              v-model='dtoVersion',
              mono,
              :label='$t("federation.wizard.dtoVersionLabel")',
              :placeholder='$t("federation.governance.dtoPlaceholder")',
              stack-label
            )
          .col-12.col-sm-8
            BaseInput(
              v-model='offerDocHash',
              mono,
              :label='$t("federation.wizard.offerDocHashLabel")',
              :placeholder='$t("federation.wizard.offerDocHashPlaceholder")',
              stack-label
            )

  template(#footer)
    .federation-wizard__footer
      .federation-wizard__footer-left
        BaseButton(
          v-if='step === 1 || (step === 4 && createdLinkActive)',
          variant='ghost',
          @click='closeWizard'
        ) {{ step === 4 ? $t('federation.wizard.skipApps') : $t('federation.common.cancel') }}
        BaseButton(
          v-else-if='step < 4',
          variant='ghost',
          @click='step = step - 1'
        ) {{ $t('federation.common.back') }}

      .federation-wizard__footer-right
        BaseButton(
          v-if='step === 1',
          variant='primary',
          :loading='discovering',
          :disabled='!canDiscover',
          @click='onDiscover'
        ) {{ $t('federation.wizard.discoverAction') }}

        BaseButton(
          v-else-if='step === 2',
          variant='primary',
          :disabled='!discovered?.level1Attested',
          @click='step = 3'
        ) {{ $t('federation.common.next') }}

        BaseButton(
          v-else-if='step === 3',
          variant='primary',
          :loading='submitting',
          :disabled='!canPropose',
          @click='onProposeLink'
        ) {{ $t('federation.wizard.proposeAction') }}

        BaseButton(
          v-else-if='step === 4 && createdLinkActive',
          variant='primary',
          :loading='enablingApp',
          :disabled='!canEnableApp',
          @click='onEnableApp'
        ) {{ $t('federation.wizard.enableAppAction') }}

        BaseButton(
          v-else-if='step === 4',
          variant='primary',
          @click='closeWizard'
        ) {{ $t('federation.common.done') }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { BaseBanner, BaseButton, BaseDialog, BaseInput, BaseSelect } from '@coopenomics/ui-kit';
import type { BaseSelectOption } from '@coopenomics/ui-kit';
import { DataRow } from 'src/shared/ui/domain';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { federationApi } from '../../../entities/Federation/api';
import type { IFederationDiscoveryResult } from '../../../entities/Federation/model/types';
import { manifestModeLabel, shortHash } from '../../../shared/lib/format';
import { t } from '../../../i18n';

const props = defineProps<{
  modelValue: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  connected: [edgeKey: string];
}>();

const dialogOpen = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
});

const step = ref(1);
const domainOrUrl = ref('');
const manifestMode = ref<Zeus.IntercoopManifestMode>(Zeus.IntercoopManifestMode.ANO_SIGNED);
const customManifestHash = ref('');

const discovering = ref(false);
const discovered = ref<IFederationDiscoveryResult | null>(null);

const accountingUnit = ref('RUB');
const openBalanceLimitAmount = ref('0.0000');
const statementDocHash = ref('');
const submitting = ref(false);
const createdEdgeKey = ref('');
const createdLinkActive = ref(false);

const selectedApp = ref('');
const dtoVersion = ref('1');
const offerDocHash = ref('');
const enablingApp = ref(false);

const stepItems = computed(() => [
  { step: 1, title: t('federation.wizard.step1Title') },
  { step: 2, title: t('federation.wizard.step2Title') },
  { step: 3, title: t('federation.wizard.step3Title') },
  { step: 4, title: t('federation.wizard.step4Title') },
]);

const manifestModeOptions = computed<BaseSelectOption[]>(() => [
  {
    value: Zeus.IntercoopManifestMode.ANO_SIGNED,
    label: manifestModeLabel(Zeus.IntercoopManifestMode.ANO_SIGNED),
  },
  {
    value: Zeus.IntercoopManifestMode.PINNED_CUSTOM,
    label: manifestModeLabel(Zeus.IntercoopManifestMode.PINNED_CUSTOM),
  },
]);

const discoveredAppOptions = computed<BaseSelectOption[]>(() =>
  (discovered.value?.apps ?? []).map((item) => ({
    value: item.app,
    label: item.app,
    caption: item.dtoVersions.join(', '),
  })),
);

const canDiscover = computed(() => {
  if (!domainOrUrl.value.trim()) return false;
  if (manifestMode.value === Zeus.IntercoopManifestMode.PINNED_CUSTOM) {
    return customManifestHash.value.trim().length > 0;
  }
  return true;
});

const canPropose = computed(
  () =>
    Boolean(discovered.value?.level1Attested) &&
    accountingUnit.value.trim().length > 0 &&
    openBalanceLimitAmount.value.trim().length > 0,
);

const canEnableApp = computed(
  () =>
    createdLinkActive.value &&
    createdEdgeKey.value.length > 0 &&
    selectedApp.value.trim().length > 0 &&
    dtoVersion.value.trim().length > 0 &&
    offerDocHash.value.trim().length > 0,
);

watch(
  () => props.modelValue,
  (open) => {
    if (open) resetForm();
  },
);

function resetForm(): void {
  step.value = 1;
  domainOrUrl.value = '';
  manifestMode.value = Zeus.IntercoopManifestMode.ANO_SIGNED;
  customManifestHash.value = '';
  discovered.value = null;
  accountingUnit.value = 'RUB';
  openBalanceLimitAmount.value = '0.0000';
  statementDocHash.value = '';
  createdEdgeKey.value = '';
  createdLinkActive.value = false;
  selectedApp.value = '';
  dtoVersion.value = '1';
  offerDocHash.value = '';
}

function closeWizard(): void {
  dialogOpen.value = false;
}

async function onDiscover(): Promise<void> {
  discovering.value = true;
  try {
    const res = await federationApi.discoverPeer({
      domainOrUrl: domainOrUrl.value.trim(),
      manifestMode: manifestMode.value,
      customManifestHash:
        manifestMode.value === Zeus.IntercoopManifestMode.PINNED_CUSTOM
          ? customManifestHash.value.trim()
          : undefined,
    });
    discovered.value = res;
    if (res.apps.length > 0) {
      selectedApp.value = res.apps[0].app;
      dtoVersion.value = res.apps[0].dtoVersions[0] ?? '1';
    }
    SuccessAlert(t('federation.wizard.discoverSuccess'));
    step.value = 2;
  } catch (err) {
    FailAlert(err);
  } finally {
    discovering.value = false;
  }
}

async function onProposeLink(): Promise<void> {
  if (!discovered.value) return;
  submitting.value = true;
  try {
    const res = await federationApi.proposeLink({
      peerChainId: discovered.value.chainId,
      peerAccount: discovered.value.account,
      endpointUrl: discovered.value.endpointUrl,
      peerRpcUrl: discovered.value.publicRpcUrl,
      manifestMode: discovered.value.manifestMode,
      manifestHash: discovered.value.manifestHash,
      protocolMin: discovered.value.protocolMin,
      protocolMax: discovered.value.protocolMax,
      openBalanceLimitAmount: openBalanceLimitAmount.value.trim(),
      accountingUnit: accountingUnit.value.trim().toUpperCase(),
      statementDocHash: statementDocHash.value.trim() || undefined,
    });
    createdEdgeKey.value = res.edgeKey;
    const link = await federationApi.loadLink(res.edgeKey);
    createdLinkActive.value = link?.status === Zeus.IntercoopLinkStatus.ACTIVE;
    SuccessAlert(t('federation.wizard.proposeSuccess'));
    emit('connected', res.edgeKey);
    step.value = 4;
  } catch (err) {
    FailAlert(err);
  } finally {
    submitting.value = false;
  }
}

async function onEnableApp(): Promise<void> {
  if (!canEnableApp.value) return;
  enablingApp.value = true;
  try {
    await federationApi.enableApp({
      edgeKey: createdEdgeKey.value,
      app: selectedApp.value.trim(),
      dtoVersion: dtoVersion.value.trim(),
      offerDocHash: offerDocHash.value.trim(),
    });
    SuccessAlert(t('federation.wizard.enableAppSuccess'));
    emit('connected', createdEdgeKey.value);
    closeWizard();
  } catch (err) {
    FailAlert(err);
  } finally {
    enablingApp.value = false;
  }
}
</script>

<style scoped lang="scss">
.federation-wizard {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.federation-wizard__steps {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--p-2);
  padding-bottom: var(--p-3);
  border-bottom: 1px solid var(--p-line);
}

.federation-wizard__step {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  color: var(--p-ink-3);
  font-size: var(--p-fs-sm);
}

.federation-wizard__step--active {
  color: var(--p-ink);
  font-weight: 600;
}

.federation-wizard__step--done {
  color: var(--p-primary);
}

.federation-wizard__step-num {
  width: 22px;
  height: 22px;
  border-radius: var(--p-r-pill);
  border: 1px solid currentColor;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--p-mono);
  font-size: var(--p-fs-xs);
  flex-shrink: 0;
}

.federation-wizard__body {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.federation-wizard__rows {
  display: flex;
  flex-direction: column;
}

.federation-wizard__footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
}

.federation-wizard__footer-left,
.federation-wizard__footer-right {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

@media (max-width: 600px) {
  .federation-wizard__steps {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
