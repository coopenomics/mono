<template lang="pug">
.contacts-page(:class='{ "contacts-page--standalone": isStandalone }')
  .contacts-page__inner
    ProvisionBackButton(v-if='isStandalone')

    .contacts-card
      header.contacts-card__head
        span.contacts-card__eyebrow {{ $t('contacts.contactsPage.eyebrow') }}
        h1.contacts-card__title {{ contacts?.full_name || $t('contacts.contactsPage.defaultOrgName') }}

      .contacts-grid
        .field
          span.field__label {{ $t('contacts.contactsPage.innLabel') }}
          .field__row
            span.field__value.field__value--mono {{ displayValue(contacts?.details?.inn) }}
            button.field__copy(
              v-if='contacts?.details?.inn',
              type='button',
              :aria-label='$t("ui.contactSheet.copyValueAriaLabel")',
              @click='copyValue("inn", contacts.details.inn)'
            )
              q-icon(:name='copiedKey === "inn" ? "check" : "content_copy"', size='14px')
        .field
          span.field__label {{ $t('contacts.contactsPage.ogrnLabel') }}
          .field__row
            span.field__value.field__value--mono {{ displayValue(contacts?.details?.ogrn) }}
            button.field__copy(
              v-if='contacts?.details?.ogrn',
              type='button',
              :aria-label='$t("ui.contactSheet.copyValueAriaLabel")',
              @click='copyValue("ogrn", contacts.details.ogrn)'
            )
              q-icon(:name='copiedKey === "ogrn" ? "check" : "content_copy"', size='14px')
        .field(v-if='chairman')
          span.field__label {{ $t('contacts.contactsPage.chairmanLabel') }}
          span.field__value {{ chairman }}

      .contacts-grid.contacts-grid--contacts
        .field(v-if='contacts?.phone')
          span.field__label {{ $t('contacts.contactsPage.phoneLabel') }}
          .field__row
            a.field__value.field__value--link(:href='`tel:${phoneHref}`') {{ contacts.phone }}
            button.field__copy(
              type='button',
              :aria-label='$t("ui.contactSheet.copyValueAriaLabel")',
              @click='copyValue("phone", contacts.phone)'
            )
              q-icon(:name='copiedKey === "phone" ? "check" : "content_copy"', size='14px')
        .field(v-if='contacts?.email')
          span.field__label Email
          .field__row
            a.field__value.field__value--link(:href='`mailto:${contacts.email}`') {{ contacts.email }}
            button.field__copy(
              type='button',
              :aria-label='$t("ui.contactSheet.copyValueAriaLabel")',
              @click='copyValue("email", contacts.email)'
            )
              q-icon(:name='copiedKey === "email" ? "check" : "content_copy"', size='14px')
        .field.field--wide(v-if='contacts?.full_address')
          span.field__label {{ $t('contacts.contactsPage.addressLabel') }}
          .field__row
            span.field__value {{ contacts.full_address }}
            button.field__copy(
              type='button',
              :aria-label='$t("ui.contactSheet.copyValueAriaLabel")',
              @click='copyValue("address", contacts.full_address)'
            )
              q-icon(:name='copiedKey === "address" ? "check" : "content_copy"', size='14px')

      footer.contacts-card__foot
        router-link.contacts-card__doc-link(to='/privacy') {{ $t('ui.contacts.privacyPolicyLabel') }}
        span.contacts-card__sep(aria-hidden='true') ·
        router-link.contacts-card__doc-link(to='/terms') {{ $t('ui.contacts.termsLabel') }}
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, ref } from 'vue';
import { useRoute } from 'vue-router';
import { copyToClipboard, Notify } from 'quasar';
import { useSystemStore } from 'src/entities/System/model';
import { ProvisionBackButton } from 'src/features/Agreementer/ProvisionBackButton';
import { t } from 'src/shared/i18n';

const route = useRoute();
const { info } = useSystemStore();

const isStandalone = computed(() => route.name === 'public-contacts');
const contacts = computed(() => info.contacts);

const chairman = computed(() => {
  const chair = contacts.value?.chairman;
  if (!chair) {
    return '';
  }
  return [chair.last_name, chair.first_name, chair.middle_name]
    .filter(Boolean)
    .join(' ');
});

const phoneHref = computed(() =>
  (contacts.value?.phone || '').replace(/\s+/g, ''),
);

const displayValue = (value?: string | null) => value || '—';

const copiedKey = ref<string | null>(null);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

async function copyValue(key: string, value?: string | null): Promise<void> {
  if (!value) return;
  try {
    await copyToClipboard(value);
    copiedKey.value = key;
    if (copiedTimer) clearTimeout(copiedTimer);
    // timing: ui — «скопировано» в карточке контактов гаснет через 1,5 с
    copiedTimer = setTimeout(() => {
      copiedKey.value = null;
      copiedTimer = null;
    }, 1500);
    Notify.create({
      type: 'positive',
      message: t('ui.contactSheet.copiedText'),
      timeout: 1200,
      position: 'top',
    });
  } catch {
    Notify.create({
      type: 'negative',
      message: t('ui.contactSheet.copyErrorText'),
      timeout: 2000,
      position: 'top',
    });
  }
}

onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<style lang="scss" scoped>
.contacts-page {
  padding: var(--p-6, 24px);
}
.contacts-page--standalone .contacts-page__inner {
  max-width: 780px;
  margin: 0 auto;
}
@media (max-width: 768px) {
  .contacts-page {
    padding: var(--p-4, 16px);
  }
}

.contacts-card {
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  box-shadow: var(--p-shadow-card);
  padding: var(--p-6, 24px);
}

.contacts-card__head {
  display: grid;
  gap: var(--p-1, 4px);
  margin-bottom: var(--p-5, 20px);
  padding-bottom: var(--p-5, 20px);
  border-bottom: 1px solid var(--p-line);
}
.contacts-card__eyebrow {
  font-size: var(--p-fs-eyebrow, 11px);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  font-weight: 600;
  color: var(--p-primary);
}
.contacts-card__title {
  margin: 0;
  font-size: var(--p-fs-h2, 20px);
  line-height: 1.3;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--p-ink);
  overflow-wrap: break-word;
}

.contacts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--p-4, 16px) var(--p-6, 24px);
}
.contacts-grid--contacts {
  margin-top: var(--p-5, 20px);
  padding-top: var(--p-5, 20px);
  border-top: 1px solid var(--p-line);
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
  min-width: 0;
}
.field--wide {
  grid-column: 1 / -1;
}
.field__label {
  font-size: var(--p-fs-meta, 12px);
  color: var(--p-ink-2);
}
.field__row {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2, 8px);
  min-width: 0;
}
.field__value {
  font-size: var(--p-fs-body, 14px);
  font-weight: 500;
  color: var(--p-ink);
  overflow-wrap: break-word;
}
.field__value--mono {
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono, 13px);
  font-variant-numeric: tabular-nums;
}
a.field__value--link,
a.field__value--link:visited {
  color: var(--p-primary);
  text-decoration: none;
  transition: color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
a.field__value--link:hover {
  color: var(--p-primary-hover);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.field__copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--p-r-xs, 6px);
  background: transparent;
  color: var(--p-ink-3);
  cursor: pointer;
  transition:
    background var(--p-dur-fast, 120ms) var(--p-ease-standard),
    color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.field__copy:hover {
  background: var(--p-surface-2);
  color: var(--p-ink-1);
}
.field__copy:focus-visible {
  outline: none;
  box-shadow: var(--p-focus-ring);
}

.contacts-card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-2, 8px);
  margin-top: var(--p-5, 20px);
  padding-top: var(--p-4, 16px);
  border-top: 1px solid var(--p-line);
  font-size: var(--p-fs-body-sm, 13px);
}
.contacts-card__doc-link,
.contacts-card__doc-link:visited {
  color: var(--p-ink-2);
  text-decoration: none;
  transition: color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.contacts-card__doc-link:hover {
  color: var(--p-primary);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.contacts-card__sep {
  color: var(--p-ink-4);
}
</style>
