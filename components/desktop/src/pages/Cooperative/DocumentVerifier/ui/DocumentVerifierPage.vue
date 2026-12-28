<template lang="pug">
q-page.verifier-page
  DocumentVerifierWidget
</template>

<script setup lang="ts">
import { DocumentVerifierWidget } from 'src/widgets/DocumentVerifier';
</script>

<style lang="scss" scoped>
.verifier-page {
  padding: var(--p-6);
}

@media (max-width: 768px) {
  .verifier-page {
    padding: var(--p-4);
  }
}
</style>
