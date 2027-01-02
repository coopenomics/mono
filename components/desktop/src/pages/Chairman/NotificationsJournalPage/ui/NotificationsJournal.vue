<template lang="pug">
q-page.notifications-journal-page
  NotificationJournalWidget
</template>

<script setup lang="ts">
import { NotificationJournalWidget } from 'src/widgets/Cooperative/Notifications/NotificationJournal';
</script>

<style scoped lang="scss">
.notifications-journal-page {
  display: flex;
  flex-direction: column;
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}
</style>
