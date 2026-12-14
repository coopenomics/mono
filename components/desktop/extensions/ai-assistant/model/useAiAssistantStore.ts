import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  aiAssistantApi,
  type AiAssistantAccess,
  type AiMessage,
  type AiSession,
  type AiStreamEvent,
} from '../api/aiAssistantApi';
import { t } from '../i18n';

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
  let wsConnectPromise: Promise<void> | null = null;
  let wsConnToken = 0;
  let storeEpoch = 0;
  let selectRequestSeq = 0;
  let loadAccessPromise: Promise<void> | null = null;

  async function loadAccess() {
    if (loadAccessPromise) return loadAccessPromise;
    const epoch = storeEpoch;
    loadAccessPromise = (async () => {
      try {
        const res = await aiAssistantApi.getAccess();
        if (epoch !== storeEpoch) return;
        access.value = res;
      } catch {
        if (epoch !== storeEpoch) return;
        access.value = null;
      } finally {
        if (epoch === storeEpoch) {
          accessLoaded.value = true;
          loadAccessPromise = null;
        }
      }
    })();
    return loadAccessPromise;
  }

  async function ensureWsConnected() {
    if (unsubscribeWs) return;
    if (wsConnectPromise) return wsConnectPromise;

    const token = ++wsConnToken;
    const epoch = storeEpoch;
    let disconnectedBeforeReturn = false;

    wsConnectPromise = (async () => {
      try {
        const unsub = await aiAssistantApi.subscribeEvents(
          (ev: AiStreamEvent) => {
            if (epoch !== storeEpoch || ev.sessionId !== activeSessionId.value) return;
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
              errorText.value = ev.error || t('aiAssistant.store.agentError');
            }
          },
          () => {
            disconnectedBeforeReturn = true;
            if (wsConnToken === token) {
              unsubscribeWs = null;
            }
          }
        );

        if (epoch !== storeEpoch || wsConnToken !== token || disconnectedBeforeReturn) {
          unsub();
          return;
        }
        unsubscribeWs = unsub;
      } finally {
        if (wsConnToken === token) {
          wsConnectPromise = null;
        }
      }
    })();

    return wsConnectPromise;
  }

  function disconnectWs() {
    wsConnToken += 1;
    wsConnectPromise = null;
    if (unsubscribeWs) {
      unsubscribeWs();
      unsubscribeWs = null;
    }
  }

  function reset() {
    storeEpoch += 1;
    selectRequestSeq += 1;
    loadAccessPromise = null;
    disconnectWs();
    drawerOpen.value = false;
    expanded.value = false;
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
    const epoch = storeEpoch;
    const list = await aiAssistantApi.listSessions();
    if (epoch !== storeEpoch) return;
    sessions.value = list;
    if (!activeSessionId.value && list.length > 0) {
      await selectSession(list[0].id);
    }
  }

  async function selectSession(sessionId: string) {
    const seq = ++selectRequestSeq;
    const epoch = storeEpoch;
    activeSessionId.value = sessionId;
    streamingText.value = '';
    toolSteps.value = [];
    thinking.value = false;
    errorText.value = null;
    messages.value = [];
    try {
      const loaded = await aiAssistantApi.getMessages(sessionId);
      if (epoch !== storeEpoch || seq !== selectRequestSeq || activeSessionId.value !== sessionId) return;
      messages.value = loaded;
    } catch (err: unknown) {
      if (epoch !== storeEpoch || seq !== selectRequestSeq || activeSessionId.value !== sessionId) return;
      errorText.value = err instanceof Error ? err.message : String(err);
    }
  }

  async function createNewSession() {
    const epoch = storeEpoch;
    const created = await aiAssistantApi.createSession();
    if (epoch !== storeEpoch) return created;
    selectRequestSeq += 1;
    sessions.value = [created, ...sessions.value];
    activeSessionId.value = created.id;
    messages.value = [];
    streamingText.value = '';
    toolSteps.value = [];
    thinking.value = false;
    errorText.value = null;
    return created;
  }

  async function deleteSession(sessionId: string) {
    const epoch = storeEpoch;
    try {
      await aiAssistantApi.deleteSession(sessionId);
      if (epoch !== storeEpoch) return;
      sessions.value = sessions.value.filter((s) => s.id !== sessionId);
      if (activeSessionId.value === sessionId) {
        activeSessionId.value = null;
        messages.value = [];
        if (sessions.value.length > 0) {
          await selectSession(sessions.value[0].id);
        }
      }
    } catch (err: unknown) {
      if (epoch !== storeEpoch) return;
      errorText.value = err instanceof Error ? err.message : String(err);
    }
  }

  async function openChat() {
    drawerOpen.value = true;
    const epoch = storeEpoch;
    void ensureWsConnected();
    try {
      await loadSessions();
      if (epoch !== storeEpoch) return;
      if (!activeSessionId.value) {
        await createNewSession();
      }
    } catch (err: unknown) {
      if (epoch !== storeEpoch) return;
      errorText.value = err instanceof Error ? err.message : String(err);
    }
  }

  function closeChat() {
    drawerOpen.value = false;
  }

  async function sendMessage(text: string, pageContext?: string): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed || sending.value) return false;

    const epoch = storeEpoch;
    if (!activeSessionId.value) {
      await createNewSession();
      if (epoch !== storeEpoch) return false;
    }
    const sid = activeSessionId.value!;

    errorText.value = null;
    sending.value = true;
    thinking.value = true;
    toolSteps.value = [];
    streamingText.value = '';

    // Оптимистично добавляем сообщение пользователя
    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const tempUserMsg: AiMessage = {
      id: tempId,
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
      if (epoch !== storeEpoch) return false;
      if (activeSessionId.value === sid) {
        streamingText.value = '';
        messages.value = [...messages.value, reply];
      }
      // Обновим список сессий (мог измениться автозаголовок)
      const list = await aiAssistantApi.listSessions();
      if (epoch === storeEpoch) {
        sessions.value = list;
      }
      return true;
    } catch (err: unknown) {
      if (epoch === storeEpoch) {
        if (activeSessionId.value === sid) {
          messages.value = messages.value.filter((m) => m.id !== tempId);
        }
        errorText.value = err instanceof Error ? err.message : String(err);
      }
      return false;
    } finally {
      if (epoch === storeEpoch) {
        sending.value = false;
        thinking.value = false;
      }
    }
  }

  async function confirmAction(sessionId: string, messageId: string, actionId: string, approve: boolean) {
    if (!sessionId) return;
    const epoch = storeEpoch;
    const updated = await aiAssistantApi.confirmAction(sessionId, messageId, actionId, approve);
    if (epoch !== storeEpoch || activeSessionId.value !== sessionId) return;
    messages.value = messages.value.map((m) => (m.id === updated.id ? updated : m));
    if (approve && updated.pendingAction?.status === 'confirmed') {
      const fresh = await aiAssistantApi.getMessages(sessionId);
      if (epoch === storeEpoch && activeSessionId.value === sessionId) {
        messages.value = fresh;
      }
    }
  }

  function markActionConfirmedLocally(sessionId: string, messageId: string, actionId: string, syncError?: string) {
    if (activeSessionId.value !== sessionId) return;
    messages.value = messages.value.map((m) => {
      if (m.id !== messageId || !m.pendingAction || m.pendingAction.actionId !== actionId) return m;
      return {
        ...m,
        pendingAction: {
          ...m.pendingAction,
          status: 'confirmed',
          error: syncError || m.pendingAction.error,
        },
      };
    });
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
    markActionConfirmedLocally,
  };
});
