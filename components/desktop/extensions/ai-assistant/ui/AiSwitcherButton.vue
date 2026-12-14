<template lang="pug">
button.ai-switcher-btn(
  v-if='visible',
  type='button',
  title='Открыть @ai (Персональный помощник)',
  @click='onOpen'
)
  span.ai-switcher-btn__left
    q-icon(name='auto_awesome', size='16px')
    span Спросить @ai
  q-icon.ai-switcher-btn__arrow(name='chevron_right', size='16px')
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
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: var(--p-2) var(--p-3);
  border-radius: var(--p-r-sm);
  border: 1px solid var(--p-primary-line);
  background: var(--p-primary-soft);
  color: var(--p-primary);
  font-size: var(--p-fs-body-sm, 13px);
  font-weight: 600;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.ai-switcher-btn:hover {
  background: var(--p-primary);
  border-color: var(--p-primary);
  color: var(--p-surface);
}
.ai-switcher-btn__left {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
}
.ai-switcher-btn__arrow {
  opacity: 0.7;
}
</style>
