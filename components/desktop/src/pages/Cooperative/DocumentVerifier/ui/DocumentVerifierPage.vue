<template lang="pug">
q-page.verifier-page
  DocumentVerifierWidget(:show-index-status='showIndexStatus')
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { DocumentVerifierWidget } from 'src/widgets/DocumentVerifier';

const route = useRoute();
// Сводка локального индекса ключей показывается только на столе совета;
// на столе пайщика экран сразу открывает проверку документов.
const showIndexStatus = computed(() => route.name !== 'user-document-verifier');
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
