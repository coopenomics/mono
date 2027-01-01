<template lang="pug">
.signature-card(:class='`signature-card--${signature.status}`')
  .signature-card__head
    Avatar(
      :name='signature.signer.fullName',
      :src='signature.signer.avatar',
      size='sm'
    )
    .signature-card__signer
      span.signature-card__name {{ signature.signer.fullName }}
      AccountBadge(
        v-if='signature.signer.accountName',
        :account-name='signature.signer.accountName',
        size='sm'
      )
    .signature-card__status-row
      BaseBadge(:variant='statusVariant') {{ statusLabel }}
      span.signature-card__date(v-if='signature.signedAt') {{ signature.signedAt }}

  .signature-card__hash(v-if='signature.status === "signed" && signature.hash')
    .signature-card__hash-head
      span.signature-card__hash-label {{ $t('ui.signatureCard.hashLabel') }}
      button.signature-card__copy(
        type='button',
        :aria-label='$t("ui.contactSheet.copyValueAriaLabel")',
        @click='copyHash'
      )
        q-icon(:name='copied ? "check" : "content_copy"', size='14px')
    span.signature-card__hash-value {{ signature.hash }}

  BaseBanner(
    v-if='signature.status === "rejected" && signature.rejectionReason',
    variant='neg'
  )
    strong {{ $t('ui.signatureCard.rejectedText') }}
    |  {{ signature.rejectionReason }}
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { copyToClipboard, Notify } from 'quasar';
import { Avatar, BaseBadge, BaseBanner } from '@coopenomics/ui-kit';
import { AccountBadge } from 'src/shared/ui/domain/AccountBadge';
import type { SignatureCardProps, SignatureStatus } from './SignatureCard.types';
import { t } from 'src/shared/i18n';

const props = defineProps<SignatureCardProps>();

const STATUS_VARIANT: Record<SignatureStatus, 'pos' | 'neg' | 'warn'> = {
  signed: 'pos',
  rejected: 'neg',
  pending: 'warn',
};
const STATUS_LABEL: Record<SignatureStatus, string> = {
  signed: t('ui.signatureCard.status.signed'),
  rejected: t('ui.signatureCard.status.rejected'),
  pending: t('ui.signatureCard.status.pending'),
};

const statusVariant = computed(() => STATUS_VARIANT[props.signature.status]);
const statusLabel = computed(() => STATUS_LABEL[props.signature.status]);

const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

async function copyHash(): Promise<void> {
  if (!props.signature.hash) return;
  try {
    await copyToClipboard(props.signature.hash);
    copied.value = true;
    if (copiedTimer) clearTimeout(copiedTimer);
    // timing: ui — «скопировано» в карточке подписи гаснет через 1,5 с
    copiedTimer = setTimeout(() => {
      copied.value = false;
      copiedTimer = null;
    }, 1500);
    Notify.create({ type: 'positive', message: t('ui.contactSheet.copiedText'), timeout: 1200, position: 'top' });
  } catch {
    Notify.create({ type: 'negative', message: t('ui.contactSheet.copyErrorText'), timeout: 2000, position: 'top' });
  }
}

onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<style scoped>
.signature-card {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
  padding: var(--p-4, 16px);
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  box-shadow: var(--p-shadow-card);
  color: var(--p-ink);
  font-size: var(--p-fs-body, 14px);
  line-height: var(--p-lh-body, 1.55);
}

.signature-card__head {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: var(--p-3, 12px);
}

.signature-card__signer {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
  min-width: 0;
}

.signature-card__name {
  font-weight: 600;
  color: var(--p-ink);
  overflow-wrap: anywhere;
}

.signature-card__status-row {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2, 8px);
}

.signature-card__date {
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body-sm, 1.5);
  font-variant-numeric: tabular-nums;
}

.signature-card__hash {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
  padding: var(--p-2, 8px) var(--p-3, 12px);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-sm, 8px);
}
.signature-card__hash-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2, 8px);
}
.signature-card__hash-label {
  color: var(--p-ink-2);
  font-size: var(--p-fs-meta, 12px);
  line-height: var(--p-lh-meta, 1.4);
}
.signature-card__copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--p-r-xs, 6px);
  background: transparent;
  color: var(--p-ink-3);
  cursor: pointer;
  transition: background var(--p-dur-fast, 120ms) var(--p-ease-standard), color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.signature-card__copy:hover {
  background: var(--p-line-1);
  color: var(--p-ink-1);
}
.signature-card__copy:focus-visible {
  outline: none;
  box-shadow: var(--p-focus-ring);
}
.signature-card__hash-value {
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-1);
  word-break: break-all;
}
</style>
