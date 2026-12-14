<template lang="pug">
button.ai-switcher-btn(
  v-if='visible',
  type='button',
  title='Открыть @ai (Персональный помощник)',
  @click.stop='onOpen'
)
  q-icon(name='auto_awesome', size='14px')
  span @ai
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useSessionStore } from 'src/entities/Session';
import { useAiAssistantStore } from '../model/useAiAssistantStore';

const session = useSessionStore();
const aiStore = useAiAssistantStore();

const visible = computed(() => Boolean(session.isAuth && aiStore.access?.enabled && aiStore.access?.canUse));

onMounted(() => {
  if (session.isAuth && !aiStore.accessLoaded) {
    void aiStore.loadAccess();
  }
});

watch(
  () => session.isAuth,
  (isAuth) => {
    if (isAuth) {
      void aiStore.loadAccess();
    } else {
      aiStore.disconnectWs();
      aiStore.closeChat();
    }
  }
);

function onOpen() {
  void aiStore.openChat();
}
</script>

<style scoped>
.ai-switcher-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
  padding: 3px var(--p-2);
  border-radius: var(--p-r-pill);
  border: 1px solid var(--p-primary-line);
  background: var(--p-primary-soft);
  color: var(--p-primary);
  font-size: var(--p-fs-meta);
  font-weight: 600;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.ai-switcher-btn:hover {
  background: var(--p-primary);
  color: var(--p-surface);
}
</style>
