<template lang='pug'>
.contact-footer.text-center
  .contact-footer__text(v-if='text') {{ text }}
  .contact-footer__links
    router-link.contact-footer__link(to='/privacy') {{ $t('ui.contacts.privacyPolicyLabel') }}
    span.contact-footer__sep(aria-hidden='true') ·
    router-link.contact-footer__link(to='/terms') {{ $t('ui.contacts.termsLabel') }}
</template>

<script setup lang='ts'>
defineProps({
  text: {
    type: String,
    required: false,
    default: '',
  },
});
</script>

<style scoped>
.contact-footer {
  max-width: 600px;
  margin: 0 auto;
  padding: var(--p-2, 8px) var(--p-3, 12px);
  font-size: 11.5px;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink-3);
}

.contact-footer__text {
  margin-bottom: var(--p-1, 4px);
}

.contact-footer__links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: var(--p-2, 8px);
}

.contact-footer__link,
.contact-footer__link:visited {
  color: var(--p-ink-3);
  text-decoration: none;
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
