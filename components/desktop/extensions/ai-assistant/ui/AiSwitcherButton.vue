<template lang="pug">
button.ai-switcher-btn(
  v-if='visible',
  type='button',
  :title='$t("aiAssistant.switcher.title")',
  @click='onOpen'
)
  span.ai-switcher-btn__left
    span.ai-switcher-btn__icon
      q-icon(name='auto_awesome', size='15px')
    span.ai-switcher-btn__label {{ $t('aiAssistant.switcher.label') }}
  q-icon.ai-switcher-btn__arrow(name='chevron_right', size='16px')
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useSessionStore } from 'src/entities/Session';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { useAiAssistantStore } from '../model/useAiAssistantStore';

const session = useSessionStore();
const desktop = useDesktopStore();
const aiStore = useAiAssistantStore();

const visible = computed(() => Boolean(session.isAuth && aiStore.access?.enabled && aiStore.access?.canUse));

onMounted(() => {
  if (session.isAuth && !aiStore.accessLoaded) {
    void aiStore.loadAccess();
  }
});

watch(
  () => [session.isAuth, session.username] as const,
  ([isAuth, username], [prevAuth, prevUsername]) => {
    if (!isAuth) {
      aiStore.reset();
    } else if (!prevAuth || username !== prevUsername || !aiStore.accessLoaded) {
      void aiStore.loadAccess();
    }
  }
);

watch(
  () => desktop.workspaceMenus.length,
  () => {
    if (session.isAuth) {
      void aiStore.loadAccess();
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
  height: 36px;
  padding: 0 var(--p-2) 0 var(--p-2);
  border-radius: var(--p-r-sm);
  border: 1px solid var(--p-line-1);
  background: var(--p-surface);
  color: var(--p-ink);
  font-size: var(--p-fs-body-sm, 13px);
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}
.ai-switcher-btn:hover {
  border-color: var(--p-primary-line);
  background: var(--p-primary-soft);
  color: var(--p-primary);
}
.ai-switcher-btn__left {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
  min-width: 0;
}
.ai-switcher-btn__icon {
  width: 22px;
  height: 22px;
  border-radius: var(--p-r-sm);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--p-primary-soft);
  color: var(--p-primary);
  flex-shrink: 0;
}
.ai-switcher-btn__label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ai-switcher-btn__arrow {
  color: var(--p-ink-3);
  flex-shrink: 0;
  transition: transform 0.15s ease, color 0.15s ease;
}
.ai-switcher-btn:hover .ai-switcher-btn__arrow {
  color: var(--p-primary);
  transform: translateX(1px);
}
</style>
