<template lang="pug">
.link-governance
  .link-governance__title {{ $t('federation.governance.sectionTitle') }}

  BaseBanner(v-if='summary?.hasUnresolvedMismatch', variant='neg')
    | {{ $t('federation.governance.mismatchWarning') }}

  .link-governance__summary(v-if='summary')
    DataRow(
      align='spread',
      :label='$t("federation.governance.activeHolds")',
      :value='String(summary.activeHoldsCount)',
      mono
    )
    DataRow(
      align='spread',
      :label='$t("federation.governance.outbound")',
      :value='summary.outboundBalance',
      mono
    )
    DataRow(
      align='spread',
      :label='$t("federation.governance.inbound")',
      :value='summary.inboundBalance',
      mono
    )
    DataRow(
      align='spread',
      :label='$t("federation.governance.netBalance")',
      :value='summary.netBalance',
      mono
    )

  //- Подключение прикладного приложения Уровня 2 (только на активном ребре)
  .link-governance__section(v-if='canManage && link.status === Zeus.IntercoopLinkStatus.ACTIVE')
    .link-governance__subtitle {{ $t('federation.governance.level2Title') }}
    BaseInput(
      v-model='appCode',
      mono,
      :placeholder='$t("federation.governance.appPlaceholder")'
    )
    .row.q-col-gutter-sm
      .col-4
        BaseInput(
          v-model='dtoVersion',
          mono,
          :placeholder='$t("federation.governance.dtoPlaceholder")'
        )
      .col-8
        BaseInput(
          v-model='offerDocHash',
          mono,
          :placeholder='$t("federation.governance.offerPlaceholder")'
        )
    BaseButton(
      variant='secondary',
      size='sm',
      :loading='enabling',
      :disabled='!canSubmitApp',
      @click='onEnableApp'
    ) {{ $t('federation.governance.enableAppBtn') }}

  //- Управленческие действия через Совет кооператива
  .link-governance__actions(v-if='canManage')
    BaseInput(
      v-model='reason',
      :label='$t("federation.governance.reasonLabel")',
      :placeholder='$t("federation.governance.reasonPlaceholder")',
      stack-label
    )

    .link-governance__buttons
      BaseButton(
        variant='secondary',
        size='sm',
        :loading='busy === "recheck"',
        @click='onRecheck'
      ) {{ $t('federation.governance.recheckAction') }}

      BaseButton(
        v-if='canPause',
        variant='secondary',
        size='sm',
        :loading='busy === "pause"',
        @click='onPause'
      ) {{ $t('federation.governance.pauseAction') }}

      BaseButton(
        v-if='canResume',
        variant='primary',
        size='sm',
        :loading='busy === "resume"',
        @click='onResume'
      ) {{ $t('federation.governance.resumeAction') }}

      BaseButton(
        v-if='canSuspend',
        variant='danger',
        size='sm',
        :loading='busy === "suspend"',
        @click='onSuspend'
      ) {{ $t('federation.governance.suspendAction') }}

      BaseButton(
        v-if='canClose',
        variant='danger',
        size='sm',
        :loading='busy === "close"',
        @click='onCloseLink'
      ) {{ $t('federation.governance.closeLinkAction') }}
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { BaseBanner, BaseButton, BaseInput } from '@coopenomics/ui-kit';
import { DataRow } from 'src/shared/ui/domain';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useConfirm } from 'src/shared/lib/composables';
import { useLiveReload } from 'src/shared/lib/realtime';
import { federationApi } from '../../../entities/Federation/api';
import type {
  IFederationGovernanceSummary,
  IFederationLink,
} from '../../../entities/Federation/model/types';
import { linkStatusLabel } from '../../../shared/lib/format';
import { FEDERATION_LIVE_TABLES } from '../../../shared/lib/live';
import { t } from '../../../i18n';

const props = defineProps<{
  link: IFederationLink;
  canManage: boolean;
}>();

const emit = defineEmits<{
  changed: [];
}>();

const { confirm } = useConfirm();

const summary = ref<IFederationGovernanceSummary | null>(null);
const reason = ref('');
const busy = ref<string | null>(null);

const appCode = ref('');
const dtoVersion = ref('1');
const offerDocHash = ref('');
const enabling = ref(false);

const canPause = computed(
  () =>
    props.link.status === Zeus.IntercoopLinkStatus.ACTIVE ||
    props.link.status === Zeus.IntercoopLinkStatus.DEGRADED,
);

const canResume = computed(() => props.link.status === Zeus.IntercoopLinkStatus.PAUSED);

const canSuspend = computed(
  () =>
    props.link.status === Zeus.IntercoopLinkStatus.ACTIVE ||
    props.link.status === Zeus.IntercoopLinkStatus.DEGRADED ||
    props.link.status === Zeus.IntercoopLinkStatus.PAUSED,
);

const canClose = computed(
  () =>
    props.link.status === Zeus.IntercoopLinkStatus.SUSPENDED && Boolean(summary.value?.canCloseLink),
);

const canSubmitApp = computed(
  () =>
    appCode.value.trim().length > 0 &&
    dtoVersion.value.trim().length > 0 &&
    offerDocHash.value.trim().length > 0,
);

async function loadSummary(): Promise<void> {
  if (!props.link.edgeKey) return;
  try {
    summary.value = await federationApi.loadGovernanceSummary(props.link.edgeKey);
  } catch (err) {
    FailAlert(err);
  }
}

onMounted(() => {
  void loadSummary();
});

watch(
  () => props.link.edgeKey,
  () => {
    reason.value = '';
    void loadSummary();
  },
);

useLiveReload(FEDERATION_LIVE_TABLES, loadSummary);

async function onRecheck(): Promise<void> {
  busy.value = 'recheck';
  try {
    const res = await federationApi.recheckAttestation(props.link.edgeKey);
    SuccessAlert(
      t('federation.governance.recheckDone', {
        status: linkStatusLabel(res.status),
      }),
    );
    emit('changed');
    await loadSummary();
  } catch (err) {
    FailAlert(err);
  } finally {
    busy.value = null;
  }
}

async function onPause(): Promise<void> {
  const holds = summary.value?.activeHoldsCount ?? props.link.activeHoldsCount;
  const net = summary.value?.netBalance ?? props.link.outboundBalance;
  const ok = await confirm({
    title: t('federation.governance.pauseConfirmTitle'),
    message: t('federation.governance.pauseConfirmMessage', { holds, net }),
    confirmLabel: t('federation.governance.pauseConfirmBtn'),
  });
  if (!ok) return;

  busy.value = 'pause';
  try {
    await federationApi.proposePause({
      edgeKey: props.link.edgeKey,
      reason: reason.value.trim() || undefined,
    });
    SuccessAlert(t('federation.governance.pauseSuccess'));
    reason.value = '';
    emit('changed');
    await loadSummary();
  } catch (err) {
    FailAlert(err);
  } finally {
    busy.value = null;
  }
}

async function onResume(): Promise<void> {
  const ok = await confirm({
    title: t('federation.governance.resumeConfirmTitle'),
    message: t('federation.governance.resumeConfirmMessage'),
    confirmLabel: t('federation.governance.resumeConfirmBtn'),
  });
  if (!ok) return;

  busy.value = 'resume';
  try {
    await federationApi.proposeResume({
      edgeKey: props.link.edgeKey,
      reason: reason.value.trim() || undefined,
    });
    SuccessAlert(t('federation.governance.resumeSuccess'));
    reason.value = '';
    emit('changed');
    await loadSummary();
  } catch (err) {
    FailAlert(err);
  } finally {
    busy.value = null;
  }
}

async function onSuspend(): Promise<void> {
  const holds = summary.value?.activeHoldsCount ?? props.link.activeHoldsCount;
  const outbound = summary.value?.outboundBalance ?? props.link.outboundBalance;
  const inbound = summary.value?.inboundBalance ?? props.link.inboundBalance;
  const net = summary.value?.netBalance ?? props.link.outboundBalance;
  const ok = await confirm({
    title: t('federation.governance.suspendConfirmTitle'),
    message: t('federation.governance.suspendConfirmMessage', { holds, outbound, inbound, net }),
    note: t('federation.governance.suspendConfirmNote'),
    confirmLabel: t('federation.governance.suspendConfirmBtn'),
    danger: true,
  });
  if (!ok) return;

  busy.value = 'suspend';
  try {
    await federationApi.proposeSuspend({
      edgeKey: props.link.edgeKey,
      reason: reason.value.trim() || undefined,
    });
    SuccessAlert(t('federation.governance.suspendSuccess'));
    reason.value = '';
    emit('changed');
    await loadSummary();
  } catch (err) {
    FailAlert(err);
  } finally {
    busy.value = null;
  }
}

async function onCloseLink(): Promise<void> {
  const ok = await confirm({
    title: t('federation.governance.closeLinkConfirmTitle'),
    message: t('federation.governance.closeLinkConfirmMessage'),
    confirmLabel: t('federation.governance.closeLinkConfirmBtn'),
    danger: true,
  });
  if (!ok) return;

  busy.value = 'close';
  try {
    await federationApi.closeLink(props.link.edgeKey);
    SuccessAlert(t('federation.governance.closeLinkSuccess'));
    emit('changed');
    await loadSummary();
  } catch (err) {
    FailAlert(err);
  } finally {
    busy.value = null;
  }
}

async function onEnableApp(): Promise<void> {
  if (!canSubmitApp.value) return;
  enabling.value = true;
  try {
    await federationApi.enableApp({
      edgeKey: props.link.edgeKey,
      app: appCode.value.trim(),
      dtoVersion: dtoVersion.value.trim(),
      offerDocHash: offerDocHash.value.trim(),
    });
    appCode.value = '';
    dtoVersion.value = '1';
    offerDocHash.value = '';
    SuccessAlert(t('federation.governance.enableAppSuccess'));
    emit('changed');
  } catch (err) {
    FailAlert(err);
  } finally {
    enabling.value = false;
  }
}
</script>

<style scoped lang="scss">
.link-governance {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
}

.link-governance__title {
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}

.link-governance__subtitle {
  font-size: var(--p-fs-sm);
  font-weight: 600;
  color: var(--p-ink-2);
}

.link-governance__summary,
.link-governance__section,
.link-governance__actions {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.link-governance__section,
.link-governance__actions {
  padding-top: var(--p-3);
  border-top: 1px solid var(--p-line);
}

.link-governance__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-2);
  padding-top: var(--p-2);
}
</style>
