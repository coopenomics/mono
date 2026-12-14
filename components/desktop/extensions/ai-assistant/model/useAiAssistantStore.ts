import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  aiAssistantApi,
  type AiAssistantAccess,
  type AiMessage,
  type AiSession,
  type AiStreamEvent,
} from '../api/aiAssistantApi';

export const useAiAssistantStore = defineStore('ai-assistant', () => {
  const access = ref<AiAssistantAccess | null>(null);
  const accessLoaded = ref(false);
  const drawerOpen = ref(false);
  const expanded = ref(false);

  const sessions = ref<AiSession[]>([]);
  const activeSessionId = ref<string | null>(null);
  const messages = ref<AiMessage[]>([]);

  const sending = ref(false);
  const thinking = ref(false);
  const toolSteps = ref<string[]>([]);
  const streamingText = ref('');
  const errorText = ref<string | null>(null);

  let unsubscribeWs: (() => void) | null = null;

  async function loadAccess() {
    try {
      access.value = await aiAssistantApi.getAccess();
    } catch {
      access.value = null;
    } finally {
      accessLoaded.value = true;
    }
  }

  async function ensureWsConnected() {
    if (unsubscribeWs) return;
    unsubscribeWs = await aiAssistantApi.subscribeEvents(
      (ev: AiStreamEvent) => {
        if (ev.sessionId !== activeSessionId.value) return;
        if (ev.type === 'thinking_start') {
          thinking.value = true;
          toolSteps.value = [];
          streamingText.value = '';
        } else if (ev.type === 'tool_status' && ev.toolStatus) {
          thinking.value = true;
          streamingText.value = '';
          toolSteps.value = [...toolSteps.value, ev.toolStatus];
        } else if (ev.type === 'token_chunk' && ev.text) {
          streamingText.value += ev.text;
        } else if (ev.type === 'thinking_end' || ev.type === 'done') {
          thinking.value = false;
        } else if (ev.type === 'error') {
          thinking.value = false;
          errorText.value = ev.error || 'Ошибка ответа агента';
        }
      },
      () => {
        unsubscribeWs = null;
      }
    );
  }

  function disconnectWs() {
    if (unsubscribeWs) {
      unsubscribeWs();
      unsubscribeWs = null;
    }
  }

  function reset() {
    disconnectWs();
    drawerOpen.value = false;
    access.value = null;
    accessLoaded.value = false;
    sessions.value = [];
    activeSessionId.value = null;
    messages.value = [];
    sending.value = false;
    thinking.value = false;
    toolSteps.value = [];
    streamingText.value = '';
    errorText.value = null;
  }

  async function loadSessions() {
    sessions.value = await aiAssistantApi.listSessions();
    if (!activeSessionId.value && sessions.value.length > 0) {
      await selectSession(sessions.value[0].id);
    }
  }

  async function selectSession(sessionId: string) {
    activeSessionId.value = sessionId;
    streamingText.value = '';
    toolSteps.value = [];
    errorText.value = null;
    messages.value = await aiAssistantApi.getMessages(sessionId);
  }

  async function createNewSession() {
    const created = await aiAssistantApi.createSession();
    sessions.value = [created, ...sessions.value];
    activeSessionId.value = created.id;
    messages.value = [];
    streamingText.value = '';
    toolSteps.value = [];
    errorText.value = null;
    return created;
  }

  async function deleteSession(sessionId: string) {
    await aiAssistantApi.deleteSession(sessionId);
    sessions.value = sessions.value.filter((s) => s.id !== sessionId);
    if (activeSessionId.value === sessionId) {
      activeSessionId.value = null;
      messages.value = [];
      if (sessions.value.length > 0) {
        await selectSession(sessions.value[0].id);
      }
    }
  }

  async function openChat() {
    drawerOpen.value = true;
    await ensureWsConnected();
    await loadSessions();
    if (!activeSessionId.value) {
      await createNewSession();
    }
  }

  function closeChat() {
    drawerOpen.value = false;
  }

  async function sendMessage(text: string, pageContext?: string) {
    const trimmed = text.trim();
    if (!trimmed || sending.value) return;

    if (!activeSessionId.value) {
      await createNewSession();
    }
    const sid = activeSessionId.value!;

    errorText.value = null;
    sending.value = true;
    thinking.value = true;
    toolSteps.value = [];
    streamingText.value = '';

    // Оптимистично добавляем сообщение пользователя
    const tempUserMsg: AiMessage = {
      id: `tmp-${Date.now()}`,
      sessionId: sid,
      role: 'user',
      content: trimmed,
      inputTokens: 0,
      outputTokens: 0,
      audioSeconds: 0,
      costRub: 0,
      createdAt: new Date().toISOString(),
    };
    messages.value = [...messages.value, tempUserMsg];

    try {
      await ensureWsConnected();
      const reply = await aiAssistantApi.sendMessage(sid, trimmed, pageContext);
      streamingText.value = '';
      messages.value = [...messages.value, reply];
      // Обновим список сессий (мог измениться автозаголовок)
      sessions.value = await aiAssistantApi.listSessions();
    } catch (err: unknown) {
      errorText.value = err instanceof Error ? err.message : String(err);
    } finally {
      sending.value = false;
      thinking.value = false;
    }
  }

  async function confirmAction(messageId: string, actionId: string, approve: boolean) {
    if (!activeSessionId.value) return;
    const updated = await aiAssistantApi.confirmAction(activeSessionId.value, messageId, actionId, approve);
    messages.value = messages.value.map((m) => (m.id === updated.id ? updated : m));
    if (approve && updated.pendingAction?.status === 'confirmed') {
      messages.value = await aiAssistantApi.getMessages(activeSessionId.value);
    }
  }

  return {
    access,
    accessLoaded,
    drawerOpen,
    expanded,
    sessions,
    activeSessionId,
    messages,
    sending,
    thinking,
    toolSteps,
    streamingText,
    errorText,
    loadAccess,
    openChat,
    closeChat,
    disconnectWs,
    reset,
    loadSessions,
    selectSession,
    createNewSession,
    deleteSession,
    sendMessage,
    confirmAction,
  };
});
