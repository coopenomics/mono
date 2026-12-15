import { defineStore } from 'pinia';
import { readonly, ref, type Ref } from 'vue';
import {
  aiAssistantApi,
  type AiAssistantAccess,
  type AiMessage,
  type AiSession,
  type AiStreamEvent,
} from '../api/aiAssistantApi';
import { t } from '../i18n';

interface AiStoreState {
  access: Ref<AiAssistantAccess | null>;
  accessLoaded: Ref<boolean>;
  drawerOpen: Ref<boolean>;
  expanded: Ref<boolean>;
  sessions: Ref<AiSession[]>;
  activeSessionId: Ref<string | null>;
  messages: Ref<AiMessage[]>;
  sending: Ref<boolean>;
  thinking: Ref<boolean>;
  toolSteps: Ref<string[]>;
  streamingText: Ref<string>;
  errorText: Ref<string | null>;
  storeEpoch: Ref<number>;
}

interface AiStoreCtx {
  unsubscribeWs: (() => void) | null;
  wsConnectPromise: Promise<void> | null;
  wsConnToken: number;
  selectRequestSeq: number;
  sessionsSeq: number;
  loadAccessPromise: Promise<void> | null;
  openChatPromise: Promise<void> | null;
}

function createAiState(): AiStoreState {
  return {
    access: ref<AiAssistantAccess | null>(null),
    accessLoaded: ref(false),
    drawerOpen: ref(false),
    expanded: ref(false),
    sessions: ref<AiSession[]>([]),
    activeSessionId: ref<string | null>(null),
    messages: ref<AiMessage[]>([]),
    sending: ref(false),
    thinking: ref(false),
    toolSteps: ref<string[]>([]),
    streamingText: ref(''),
    errorText: ref<string | null>(null),
    storeEpoch: ref(0),
  };
}

function createAiCtx(): AiStoreCtx {
  return {
    unsubscribeWs: null,
    wsConnectPromise: null,
    wsConnToken: 0,
    selectRequestSeq: 0,
    sessionsSeq: 0,
    loadAccessPromise: null,
    openChatPromise: null,
  };
}

const STREAM_EVENT_HANDLERS: Partial<Record<AiStreamEvent['type'], (state: AiStoreState, ev: AiStreamEvent) => void>> = {
  thinking_start: (state) => {
    state.thinking.value = true;
    state.toolSteps.value = [];
    state.streamingText.value = '';
  },
  tool_status: (state, ev) => {
    if (!ev.toolStatus) return;
    state.thinking.value = true;
    state.streamingText.value = '';
    state.toolSteps.value = [...state.toolSteps.value, ev.toolStatus];
  },
  token_chunk: (state, ev) => {
    if (ev.text) state.streamingText.value += ev.text;
  },
  thinking_end: (state) => {
    state.thinking.value = false;
  },
  done: (state) => {
    state.thinking.value = false;
  },
  error: (state, ev) => {
    state.thinking.value = false;
    state.errorText.value = ev.error || t('aiAssistant.store.agentError');
  },
};

function handleStreamEvent(state: AiStoreState, epoch: number, ev: AiStreamEvent): void {
  if (epoch !== state.storeEpoch.value || ev.sessionId !== state.activeSessionId.value) return;
  STREAM_EVENT_HANDLERS[ev.type]?.(state, ev);
}

async function loadAccessFn(state: AiStoreState, ctx: AiStoreCtx): Promise<void> {
  if (ctx.loadAccessPromise) return ctx.loadAccessPromise;
  const epoch = state.storeEpoch.value;
  ctx.loadAccessPromise = (async () => {
    try {
      const res = await aiAssistantApi.getAccess();
      if (epoch !== state.storeEpoch.value) return;
      state.access.value = res;
    } catch {
      if (epoch !== state.storeEpoch.value) return;
      state.access.value = null;
    } finally {
      if (epoch === state.storeEpoch.value) {
        state.accessLoaded.value = true;
        ctx.loadAccessPromise = null;
      }
    }
  })();
  return ctx.loadAccessPromise;
}

async function ensureWsConnectedFn(state: AiStoreState, ctx: AiStoreCtx): Promise<void> {
  if (ctx.unsubscribeWs) return;
  if (ctx.wsConnectPromise) return ctx.wsConnectPromise;

  const token = ++ctx.wsConnToken;
  const epoch = state.storeEpoch.value;
  let disconnectedBeforeReturn = false;

  ctx.wsConnectPromise = (async () => {
    try {
      const unsub = await aiAssistantApi.subscribeEvents(
        (ev) => handleStreamEvent(state, epoch, ev),
        () => {
          disconnectedBeforeReturn = true;
          if (ctx.wsConnToken === token) ctx.unsubscribeWs = null;
        }
      );
      if (epoch !== state.storeEpoch.value || ctx.wsConnToken !== token || disconnectedBeforeReturn) {
        unsub();
        return;
      }
      ctx.unsubscribeWs = unsub;
    } finally {
      if (ctx.wsConnToken === token) ctx.wsConnectPromise = null;
    }
  })();

  return ctx.wsConnectPromise;
}

function disconnectWsFn(ctx: AiStoreCtx): void {
  ctx.wsConnToken += 1;
  ctx.wsConnectPromise = null;
  if (ctx.unsubscribeWs) {
    ctx.unsubscribeWs();
    ctx.unsubscribeWs = null;
  }
}

function resetFn(state: AiStoreState, ctx: AiStoreCtx): void {
  state.storeEpoch.value += 1;
  ctx.selectRequestSeq += 1;
  ctx.sessionsSeq += 1;
  ctx.loadAccessPromise = null;
  ctx.openChatPromise = null;
  disconnectWsFn(ctx);
  state.drawerOpen.value = false;
  state.expanded.value = false;
  state.access.value = null;
  state.accessLoaded.value = false;
  state.sessions.value = [];
  state.activeSessionId.value = null;
  state.messages.value = [];
  state.sending.value = false;
  state.thinking.value = false;
  state.toolSteps.value = [];
  state.streamingText.value = '';
  state.errorText.value = null;
}

async function selectSessionFn(state: AiStoreState, ctx: AiStoreCtx, sessionId: string): Promise<void> {
  const seq = ++ctx.selectRequestSeq;
  const epoch = state.storeEpoch.value;
  state.activeSessionId.value = sessionId;
  state.streamingText.value = '';
  state.toolSteps.value = [];
  state.thinking.value = false;
  state.errorText.value = null;
  state.messages.value = [];
  try {
    const loaded = await aiAssistantApi.getMessages(sessionId);
    if (epoch !== state.storeEpoch.value || seq !== ctx.selectRequestSeq || state.activeSessionId.value !== sessionId) {
      return;
    }
    state.messages.value = loaded;
  } catch (err: unknown) {
    if (epoch !== state.storeEpoch.value || seq !== ctx.selectRequestSeq || state.activeSessionId.value !== sessionId) {
      return;
    }
    state.errorText.value = err instanceof Error ? err.message : String(err);
  }
}

async function loadSessionsFn(state: AiStoreState, ctx: AiStoreCtx): Promise<void> {
  const seq = ++ctx.sessionsSeq;
  const epoch = state.storeEpoch.value;
  const list = await aiAssistantApi.listSessions();
  if (epoch !== state.storeEpoch.value || seq !== ctx.sessionsSeq) return;
  state.sessions.value = list;
  if (!state.activeSessionId.value && list.length > 0) {
    await selectSessionFn(state, ctx, list[0].id);
  }
}

async function createNewSessionFn(state: AiStoreState, ctx: AiStoreCtx): Promise<AiSession> {
  const epoch = state.storeEpoch.value;
  const created = await aiAssistantApi.createSession();
  if (epoch !== state.storeEpoch.value) return created;
  ctx.selectRequestSeq += 1;
  state.sessions.value = [created, ...state.sessions.value];
  state.activeSessionId.value = created.id;
  state.messages.value = [];
  state.streamingText.value = '';
  state.toolSteps.value = [];
  state.thinking.value = false;
  state.errorText.value = null;
  return created;
}

async function deleteSessionFn(state: AiStoreState, ctx: AiStoreCtx, sessionId: string): Promise<void> {
  const epoch = state.storeEpoch.value;
  try {
    await aiAssistantApi.deleteSession(sessionId);
    if (epoch !== state.storeEpoch.value) return;
    state.sessions.value = state.sessions.value.filter((s) => s.id !== sessionId);
    if (state.activeSessionId.value === sessionId) {
      state.activeSessionId.value = null;
      state.messages.value = [];
      if (state.sessions.value.length > 0) {
        await selectSessionFn(state, ctx, state.sessions.value[0].id);
      }
    }
  } catch (err: unknown) {
    if (epoch !== state.storeEpoch.value) return;
    state.errorText.value = err instanceof Error ? err.message : String(err);
  }
}

async function openChatFn(state: AiStoreState, ctx: AiStoreCtx): Promise<void> {
  state.drawerOpen.value = true;
  if (ctx.openChatPromise) return ctx.openChatPromise;
  const epoch = state.storeEpoch.value;
  void ensureWsConnectedFn(state, ctx);
  let task: Promise<void> | null = null;
  task = (async () => {
    try {
      await loadSessionsFn(state, ctx);
      if (epoch !== state.storeEpoch.value) return;
      if (!state.activeSessionId.value) {
        await createNewSessionFn(state, ctx);
      }
    } catch (err: unknown) {
      if (epoch !== state.storeEpoch.value) return;
      state.errorText.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (ctx.openChatPromise === task) {
        ctx.openChatPromise = null;
      }
    }
  })();
  ctx.openChatPromise = task;
  return task;
}

function buildTempUserMessage(sessionId: string, content: string): AiMessage {
  return {
    id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sessionId,
    role: 'user',
    content,
    inputTokens: 0,
    outputTokens: 0,
    audioSeconds: 0,
    costRub: 0,
    createdAt: new Date().toISOString(),
  };
}

function handleSendError(
  state: AiStoreState,
  epoch: number,
  sid: string | null,
  tempId: string | null,
  err: unknown
): void {
  if (epoch !== state.storeEpoch.value) return;
  if (sid && tempId && state.activeSessionId.value === sid) {
    state.messages.value = state.messages.value.filter((m) => m.id !== tempId);
  }
  state.errorText.value = err instanceof Error ? err.message : String(err);
}

async function dispatchSendAndApply(
  state: AiStoreState,
  ctx: AiStoreCtx,
  sid: string,
  trimmed: string,
  epoch: number,
  pageContext?: string
): Promise<boolean> {
  await ensureWsConnectedFn(state, ctx);
  const reply = await aiAssistantApi.sendMessage(sid, trimmed, pageContext);
  if (epoch !== state.storeEpoch.value) return false;
  if (state.activeSessionId.value === sid) {
    state.streamingText.value = '';
    state.messages.value = [...state.messages.value, reply];
  }
  const list = await aiAssistantApi.listSessions();
  if (epoch === state.storeEpoch.value) state.sessions.value = list;
  return true;
}

async function sendMessageFn(
  state: AiStoreState,
  ctx: AiStoreCtx,
  text: string,
  pageContext?: string
): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed || state.sending.value) return false;

  const epoch = state.storeEpoch.value;
  state.errorText.value = null;
  state.sending.value = true;
  state.thinking.value = true;
  state.toolSteps.value = [];
  state.streamingText.value = '';

  let sid: string | null = null;
  let tempId: string | null = null;
  try {
    if (!state.activeSessionId.value) {
      await createNewSessionFn(state, ctx);
    }
    sid = epoch === state.storeEpoch.value ? state.activeSessionId.value : null;
    if (!sid) return false;

    const tempMsg = buildTempUserMessage(sid, trimmed);
    tempId = tempMsg.id;
    state.messages.value = [...state.messages.value, tempMsg];
    return await dispatchSendAndApply(state, ctx, sid, trimmed, epoch, pageContext);
  } catch (err: unknown) {
    handleSendError(state, epoch, sid, tempId, err);
    return false;
  } finally {
    if (epoch === state.storeEpoch.value) {
      state.sending.value = false;
      state.thinking.value = false;
    }
  }
}

async function confirmActionFn(
  state: AiStoreState,
  sessionId: string,
  messageId: string,
  actionId: string,
  approve: boolean
): Promise<void> {
  if (!sessionId) return;
  const epoch = state.storeEpoch.value;
  const updated = await aiAssistantApi.confirmAction(sessionId, messageId, actionId, approve);
  if (epoch !== state.storeEpoch.value || state.activeSessionId.value !== sessionId) return;
  state.messages.value = state.messages.value.map((m) => (m.id === updated.id ? updated : m));
  if (approve && updated.pendingAction?.status === 'confirmed') {
    const fresh = await aiAssistantApi.getMessages(sessionId);
    if (epoch === state.storeEpoch.value && state.activeSessionId.value === sessionId) {
      state.messages.value = fresh;
    }
  }
}

function markActionConfirmedLocallyFn(
  state: AiStoreState,
  sessionId: string,
  messageId: string,
  actionId: string,
  syncError?: string
): void {
  if (state.activeSessionId.value !== sessionId) return;
  state.messages.value = state.messages.value.map((m) => {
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

export const useAiAssistantStore = defineStore('ai-assistant', () => {
  const state = createAiState();
  const ctx = createAiCtx();

  return {
    access: state.access,
    accessLoaded: state.accessLoaded,
    drawerOpen: state.drawerOpen,
    expanded: state.expanded,
    sessions: state.sessions,
    activeSessionId: state.activeSessionId,
    messages: state.messages,
    sending: state.sending,
    thinking: state.thinking,
    toolSteps: state.toolSteps,
    streamingText: state.streamingText,
    errorText: state.errorText,
    storeEpoch: readonly(state.storeEpoch),
    loadAccess: () => loadAccessFn(state, ctx),
    openChat: () => openChatFn(state, ctx),
    closeChat: () => {
      state.drawerOpen.value = false;
    },
    disconnectWs: () => disconnectWsFn(ctx),
    reset: () => resetFn(state, ctx),
    loadSessions: () => loadSessionsFn(state, ctx),
    selectSession: (sessionId: string) => selectSessionFn(state, ctx, sessionId),
    createNewSession: () => createNewSessionFn(state, ctx),
    deleteSession: (sessionId: string) => deleteSessionFn(state, ctx, sessionId),
    sendMessage: (text: string, pageContext?: string) => sendMessageFn(state, ctx, text, pageContext),
    confirmAction: (sessionId: string, messageId: string, actionId: string, approve: boolean) =>
      confirmActionFn(state, sessionId, messageId, actionId, approve),
    markActionConfirmedLocally: (sessionId: string, messageId: string, actionId: string, syncError?: string) =>
      markActionConfirmedLocallyFn(state, sessionId, messageId, actionId, syncError),
  };
});
