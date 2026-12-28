<template lang="pug">
BaseCard.verifier-report
  //- Зона 1 (опознание) слева + Зона 2 (вердикт) справа
  .verifier-report__head
    .verifier-report__identity
      .verifier-report__title-row
        h3.verifier-report__title {{ report.name }}
        BaseBadge(v-if='report.legacy', variant='neutral') {{ $t('documentVerifier.report.legacyBadge') }}
      .verifier-report__meta(v-if='metaLine') {{ metaLine }}
    .verifier-report__verdict
      BaseBadge(:variant='verdictView.variant') {{ verdictView.label }}

  //- Список проверок C1–C6 через волосяные разделители --p-line
  .verifier-report__checks
    .verifier-report__row(v-for='(item, idx) in report.checks', :key='`${item.check}-${idx}`')
      .verifier-report__icon(:class='`verifier-report__icon--${item.status}`')
        q-icon(:name='iconForStatus(item.status)', size='18px')
      .verifier-report__body
        .verifier-report__check-head
          span.verifier-report__code.t-mono-sm {{ item.check }}
          span.verifier-report__label {{ checkLabel(item.check) }}
        .verifier-report__detail {{ item.detail }}
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { BaseBadge, BaseCard, type BaseBadgeVariant } from '@coopenomics/ui-kit';
import { t } from 'src/shared/i18n';
import type { CheckCode, CheckStatus, DocumentVerification } from 'src/shared/lib/document-verifier';

const props = defineProps<{
  report: DocumentVerification;
}>();

const verdictView = computed((): { label: string; variant: BaseBadgeVariant } => {
  switch (props.report.verdict) {
    case 'valid':
      return { label: t('documentVerifier.verdict.valid'), variant: 'pos' };
    case 'invalid':
      return { label: t('documentVerifier.verdict.invalid'), variant: 'neg' };
    default:
      return { label: t('documentVerifier.verdict.warn'), variant: 'warn' };
  }
});

function formatSignedAt(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

const metaLine = computed((): string => {
  const parts: string[] = [];
  if (props.report.signers.length > 0) {
    parts.push(`${t('documentVerifier.report.signersLabel')}: ${props.report.signers.join(', ')}`);
  }
  const formatted = formatSignedAt(props.report.signedAt);
  if (formatted) {
    parts.push(`${t('documentVerifier.report.signedAtLabel')}: ${formatted}`);
  }
  return parts.join(' · ');
});

function iconForStatus(status: CheckStatus): string {
  switch (status) {
    case 'pass':
      return 'check_circle';
    case 'fail':
      return 'cancel';
    default:
      return 'warning';
  }
}

function checkLabel(code: CheckCode): string {
  return t(`documentVerifier.checks.${code}`);
}
</script>

<style lang="scss" scoped>
.verifier-report {
  break-inside: avoid;
}

.verifier-report__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-4);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.verifier-report__identity {
  min-width: 0;
  flex: 1 1 auto;
}

.verifier-report__title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.verifier-report__title {
  margin: 0;
  font-size: var(--p-fs-h3);
  line-height: var(--p-lh-h3);
  font-weight: 600;
  color: var(--p-ink);
  word-break: break-word;
}

.verifier-report__meta {
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.verifier-report__verdict {
  flex: 0 0 auto;
}

.verifier-report__checks {
  display: flex;
  flex-direction: column;
}

.verifier-report__row {
  display: flex;
  align-items: flex-start;
  gap: var(--p-3);
  padding: var(--p-3) 0;
  border-bottom: 1px solid var(--p-line);
}

.verifier-report__row:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.verifier-report__icon {
  flex: 0 0 auto;
  margin-top: 2px;
  display: flex;
  align-items: center;
}

.verifier-report__icon--pass {
  color: var(--p-pos);
}

.verifier-report__icon--fail {
  color: var(--p-neg);
}

.verifier-report__icon--warn {
  color: var(--p-warn);
}

.verifier-report__body {
  min-width: 0;
  flex: 1 1 auto;
}

.verifier-report__check-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.verifier-report__code {
  color: var(--p-ink-3);
  font-weight: 600;
}

.verifier-report__label {
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  color: var(--p-ink);
}

.verifier-report__detail {
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  word-break: break-word;
}

@media (max-width: 600px) {
  .verifier-report__head {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
