<template lang='pug'>
.contact-footer
  span.contact-footer__brand(v-if='brandName') {{ brandName }}
  span.contact-footer__sep(v-if='brandName', aria-hidden='true') ·
  router-link.contact-footer__link(to='/contacts') {{ $t('ui.contacts.contactsLabel') }}
  span.contact-footer__sep(aria-hidden='true') ·
  router-link.contact-footer__link(to='/privacy') {{ $t('ui.contacts.privacyPolicyLabel') }}
  span.contact-footer__sep(aria-hidden='true') ·
  router-link.contact-footer__link(to='/terms') {{ $t('ui.contacts.termsLabel') }}
</template>

<script setup lang='ts'>
import { computed } from 'vue';
import { useSystemStore } from 'src/entities/System/model';

const props = defineProps({
  text: {
    type: String,
    required: false,
    default: '',
  },
});

const system = useSystemStore();

const brandName = computed(
  () => system.cooperativeDisplayName || system.info?.contacts?.full_name || props.text || '',
);
</script>

<style scoped>
.contact-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: var(--p-1, 4px) var(--p-2, 8px);
  padding: 6px var(--p-3, 12px);
  font-size: 12px;
  line-height: 1.4;
  color: var(--p-ink-3);
}

.contact-footer__brand {
  color: var(--p-ink-3);
  font-weight: 500;
}

.contact-footer__link,
.contact-footer__link:visited {
  color: var(--p-ink-3);
  text-decoration: none;
  white-space: nowrap;
  transition: color var(--p-dur-fast, 120ms) var(--p-ease-standard, ease);
}

.contact-footer__link:hover {
  color: var(--p-ink-1);
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-color: var(--p-line-2);
}

.contact-footer__sep {
  color: var(--p-ink-4);
}
</style>
