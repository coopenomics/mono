import { env } from 'src/shared/config';
import { resolveAccessToken } from 'src/shared/api/access-token';
import { currentLocale } from 'src/shared/i18n';
import { t } from '../i18n';

export interface AiAssistantAccess {
  enabled: boolean;
  canUse: boolean;
  canAdmin: boolean;
  voiceEnabled: boolean;
  voiceMaxDurationSec: number;
  roleGroup?: string | null;
  dailySpentRub?: number | null;
  dailyLimitRub?: number | null;
  monthlyGroupSpentRub?: number | null;
  monthlyGroupLimitRub?: number | null;
  isFreeModel: boolean;
}

export interface AiPendingAction {
  actionId: string;
  mutation: string;
  variables?: Record<string, unknown> | null;
  summary: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'failed';
  result?: unknown;
  error?: string | null;
}

export interface AiSession {
  id: string;
  username: string;
  title: string;
  contextType: string;
  contextId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: Array<{ name: string; status: string }> | null;
  pendingAction?: AiPendingAction | null;
  inputTokens: number;
  outputTokens: number;
  audioSeconds: number;
  costRub: number;
  model?: string | null;
  createdAt: string;
}

export interface AiStreamEvent {
  sessionId: string;
  type: 'thinking_start' | 'tool_status' | 'thinking_end' | 'token_chunk' | 'action_proposal' | 'done' | 'error';
  text?: string | null;
  toolName?: string | null;
  toolStatus?: string | null;
  pendingAction?: AiPendingAction | null;
  messageId?: string | null;
  error?: string | null;
}

export interface AiAdminConfig {
  enabled: boolean;
  hasApiKey: boolean;
  config: Record<string, any>;
}

export interface AiTestConnectionResult {
  ok: boolean;
  model?: string | null;
  latencyMs: number;
  reply?: string | null;
  error?: string | null;
}

export interface AiProviderModel {
  id: string;
  name: string;
  category: 'chat' | 'audio' | 'other';
  provider: string;
  contextLength: number;
  functionCalling: boolean;
  promptCostRub: number;
  generatedCostRub: number;
  isFree: boolean;
}

export interface AiUsageSummary {
  yearMonth: string;
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalAudioSeconds: number;
  totalTextCostRub: number;
  totalVoiceCostRub: number;
  totalCostRub: number;
  byUsers: Array<{
    username: string;
    displayName: string;
    roleGroup: string;
    requestsCount: number;
    inputTokens: number;
    outputTokens: number;
    audioSeconds: number;
    textCostRub: number;
    voiceCostRub: number;
    costRub: number;
  }>;
  byDays: Array<{
    date: string;
    requestsCount: number;
    inputTokens: number;
    outputTokens: number;
    audioSeconds: number;
    costRub: number;
  }>;
}

function createGraphqlError(gqlErr: { message?: string; extensions?: Record<string, unknown> } | undefined): Error {
  const err = new Error(gqlErr?.message || 'GraphQL error') as Error & {
    extensions?: Record<string, unknown>;
    code?: unknown;
  };
  if (gqlErr?.extensions) {
    err.extensions = gqlErr.extensions;
    if (gqlErr.extensions.code !== undefined) {
      err.code = gqlErr.extensions.code;
    }
  }
  return err;
}

async function gqlRequest<T>(
  query: string,
  variables?: Record<string, unknown>,
  timeoutMs = 30_000
): Promise<T> {
  const token = await resolveAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept-Language': currentLocale(),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  // timing: timeout — предел ожидания ответа GraphQL-запроса
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${env.BACKEND_URL}/v1/graphql`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }

    const json = await res.json();
    if (json.errors?.length) {
      throw createGraphqlError(json.errors[0]);
    }
    return json.data as T;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(t('aiAssistant.api.requestTimeout'));
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function buildWsUrl(): string {
  const base = (env.BACKEND_URL || '').replace(/\/+$/, '');
  const apiUrl = `${base}/v1/graphql`;
  const absolute = /^https?:\/\//.test(apiUrl)
    ? apiUrl
    : typeof window !== 'undefined' && window.location
      ? new URL(apiUrl, window.location.origin).toString()
      : apiUrl;
  return absolute.replace(/^http/, 'ws');
}

function closeWsSafely(ws: WebSocket): void {
  try {
    ws.close();
  } catch {
    // ignore
  }
}

function sendWsSubscribe(ws: WebSocket, subId: string): void {
  ws.send(
    JSON.stringify({
      id: subId,
      type: 'subscribe',
      payload: {
        query: `subscription {
          aiAssistantEvents {
            sessionId type text toolName toolStatus messageId error
            pendingAction { actionId mutation variables summary status result error }
          }
        }`,
      },
    })
  );
}

function createWsCleanup(ws: WebSocket, subId: string): () => void {
  return () => {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ id: subId, type: 'complete' }));
      }
      ws.close();
    } catch {
      // ignore
    }
  };
}

interface WsHandshakeContext {
  ws: WebSocket;
  token: string;
  subId: string;
  onEvent: (ev: AiStreamEvent) => void;
  onDisconnect?: () => void;
}

function handleWsFrame(
  rawData: unknown,
  ctx: WsHandshakeContext,
  onAck: () => void,
  onFailure: () => void
): void {
  try {
    const msg = JSON.parse(String(rawData));
    if (msg.type === 'connection_ack') {
      sendWsSubscribe(ctx.ws, ctx.subId);
      onAck();
    } else if (msg.type === 'next' && msg.payload?.data?.aiAssistantEvents) {
      ctx.onEvent(msg.payload.data.aiAssistantEvents as AiStreamEvent);
    } else if (msg.type === 'error') {
      onFailure();
    }
  } catch {
    // ignore malformed ws frames
  }
}

function awaitWsConnection(ctx: WsHandshakeContext): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    let disconnected = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const closeAndFail = () => {
      clearTimeout(timer);
      closeWsSafely(ctx.ws);
      done();
      if (!disconnected) {
        disconnected = true;
        ctx.onDisconnect?.();
      }
    };
    // timing: timeout — предел ожидания connection_ack при установке WebSocket-подписки
    const timer = setTimeout(closeAndFail, 3000);

    ctx.ws.onopen = () => {
      ctx.ws.send(JSON.stringify({ type: 'connection_init', payload: { authorization: `Bearer ${ctx.token}` } }));
    };
    ctx.ws.onmessage = (evt) => {
      handleWsFrame(
        evt.data,
        ctx,
        () => {
          clearTimeout(timer);
          done();
        },
        closeAndFail
      );
    };
    ctx.ws.onerror = closeAndFail;
    ctx.ws.onclose = closeAndFail;
  });
}

export const aiAssistantApi = {
  async getAccess(): Promise<AiAssistantAccess> {
    const data = await gqlRequest<{ aiAssistantAccess: AiAssistantAccess }>(`
      query {
        aiAssistantAccess {
          enabled canUse canAdmin voiceEnabled voiceMaxDurationSec
          roleGroup dailySpentRub dailyLimitRub monthlyGroupSpentRub monthlyGroupLimitRub isFreeModel
        }
      }
    `);
    return data.aiAssistantAccess;
  },

  async listSessions(): Promise<AiSession[]> {
    const data = await gqlRequest<{ aiAssistantSessions: AiSession[] }>(`
      query {
        aiAssistantSessions { id username title contextType contextId createdAt updatedAt }
      }
    `);
    return data.aiAssistantSessions;
  },

  async createSession(title?: string): Promise<AiSession> {
    const data = await gqlRequest<{ aiAssistantCreateSession: AiSession }>(
      `mutation($input: AiCreateSessionInput) {
        aiAssistantCreateSession(input: $input) { id username title contextType contextId createdAt updatedAt }
      }`,
      { input: title ? { title } : {} }
    );
    return data.aiAssistantCreateSession;
  },

  async deleteSession(sessionId: string): Promise<boolean> {
    const data = await gqlRequest<{ aiAssistantDeleteSession: boolean }>(
      'mutation($sessionId: String!) { aiAssistantDeleteSession(sessionId: $sessionId) }',
      { sessionId }
    );
    return data.aiAssistantDeleteSession;
  },

  async listUserMemories(): Promise<Array<{ id: string; fact: string; updatedAt: string }>> {
    const data = await gqlRequest<{
      aiAssistantUserMemories: Array<{ id: string; fact: string; updatedAt: string }>;
    }>('query { aiAssistantUserMemories { id fact updatedAt } }');
    return data.aiAssistantUserMemories;
  },

  async deleteUserMemory(memoryId: string): Promise<boolean> {
    const data = await gqlRequest<{ aiAssistantDeleteUserMemory: boolean }>(
      'mutation($memoryId: String!) { aiAssistantDeleteUserMemory(memoryId: $memoryId) }',
      { memoryId }
    );
    return data.aiAssistantDeleteUserMemory;
  },

  async getMessages(sessionId: string): Promise<AiMessage[]> {
    const data = await gqlRequest<{ aiAssistantMessages: AiMessage[] }>(
      `query($sessionId: String!) {
        aiAssistantMessages(sessionId: $sessionId) {
          id sessionId role content toolCalls inputTokens outputTokens audioSeconds costRub model createdAt
          pendingAction { actionId mutation variables summary status result error }
        }
      }`,
      { sessionId }
    );
    return data.aiAssistantMessages;
  },

  async sendMessage(sessionId: string, content: string, pageContext?: string): Promise<AiMessage> {
    const data = await gqlRequest<{ aiAssistantSendMessage: AiMessage }>(
      `mutation($input: AiSendMessageInput!) {
        aiAssistantSendMessage(input: $input) {
          id sessionId role content toolCalls inputTokens outputTokens audioSeconds costRub model createdAt
          pendingAction { actionId mutation variables summary status result error }
        }
      }`,
      { input: { sessionId, content, pageContext } },
      180_000
    );
    return data.aiAssistantSendMessage;
  },

  async confirmAction(sessionId: string, messageId: string, actionId: string, approve: boolean): Promise<AiMessage> {
    const data = await gqlRequest<{ aiAssistantConfirmAction: AiMessage }>(
      `mutation($input: AiConfirmActionInput!) {
        aiAssistantConfirmAction(input: $input) {
          id sessionId role content toolCalls inputTokens outputTokens audioSeconds costRub model createdAt
          pendingAction { actionId mutation variables summary status result error }
        }
      }`,
      { input: { sessionId, messageId, actionId, approve } }
    );
    return data.aiAssistantConfirmAction;
  },

  async transcribeVoice(audioBase64: string, durationSeconds: number, mimeType = 'audio/webm') {
    const data = await gqlRequest<{
      aiAssistantTranscribeVoice: { text: string; audioSeconds: number; costRub: number };
    }>(
      `mutation($input: AiTranscribeVoiceInput!) {
        aiAssistantTranscribeVoice(input: $input) { text audioSeconds costRub }
      }`,
      { input: { audioBase64, durationSeconds, mimeType } }
    );
    return data.aiAssistantTranscribeVoice;
  },

  async getAdminConfig(): Promise<AiAdminConfig> {
    const data = await gqlRequest<{ aiAssistantAdminConfig: AiAdminConfig }>(`
      query { aiAssistantAdminConfig { enabled hasApiKey config } }
    `);
    return data.aiAssistantAdminConfig;
  },

  async updateConfig(config: Record<string, unknown>): Promise<AiAdminConfig> {
    const data = await gqlRequest<{ aiAssistantUpdateConfig: AiAdminConfig }>(
      `mutation($input: AiUpdateConfigInput!) {
        aiAssistantUpdateConfig(input: $input) { enabled hasApiKey config }
      }`,
      { input: { config } }
    );
    return data.aiAssistantUpdateConfig;
  },

  async testConnection(input?: { baseUrl?: string; model?: string; apiKey?: string }): Promise<AiTestConnectionResult> {
    const data = await gqlRequest<{ aiAssistantTestConnection: AiTestConnectionResult }>(
      `mutation($input: AiTestConnectionInput) {
        aiAssistantTestConnection(input: $input) { ok model latencyMs reply error }
      }`,
      { input: input ?? {} }
    );
    return data.aiAssistantTestConnection;
  },

  async listModels(input?: { baseUrl?: string; apiKey?: string }): Promise<AiProviderModel[]> {
    const data = await gqlRequest<{ aiAssistantListModels: AiProviderModel[] }>(
      `query($input: AiTestConnectionInput) {
        aiAssistantListModels(input: $input) {
          id name category provider contextLength functionCalling promptCostRub generatedCostRub isFree
        }
      }`,
      { input: input ?? {} }
    );
    return data.aiAssistantListModels;
  },

  async getAnalytics(filter?: {
    yearMonth?: string;
    dateFrom?: string;
    dateTo?: string;
    roleGroup?: string;
    username?: string;
  }): Promise<AiUsageSummary> {
    const data = await gqlRequest<{ aiAssistantAnalytics: AiUsageSummary }>(
      `query($filter: AiAnalyticsFilterInput) {
        aiAssistantAnalytics(filter: $filter) {
          yearMonth totalRequests totalInputTokens totalOutputTokens totalAudioSeconds totalTextCostRub totalVoiceCostRub totalCostRub
          byUsers { username displayName roleGroup requestsCount inputTokens outputTokens audioSeconds textCostRub voiceCostRub costRub }
          byDays { date requestsCount inputTokens outputTokens audioSeconds costRub }
        }
      }`,
      { filter: filter ?? {} }
    );
    return data.aiAssistantAnalytics;
  },

  async getAdminUserMessages(
    username: string,
    opts?: { yearMonth?: string; dateFrom?: string; dateTo?: string }
  ): Promise<AiMessage[]> {
    const data = await gqlRequest<{ aiAssistantAdminUserMessages: AiMessage[] }>(
      `query($username: String!, $yearMonth: String, $dateFrom: String, $dateTo: String) {
        aiAssistantAdminUserMessages(username: $username, yearMonth: $yearMonth, dateFrom: $dateFrom, dateTo: $dateTo) {
          id sessionId role content inputTokens outputTokens audioSeconds costRub model createdAt
        }
      }`,
      {
        username,
        yearMonth: opts?.yearMonth,
        dateFrom: opts?.dateFrom,
        dateTo: opts?.dateTo,
      }
    );
    return data.aiAssistantAdminUserMessages;
  },

  /**
   * Подписка на WebSocket-поток событий @ai по протоколу graphql-transport-ws.
   * Дожидается connection_ack (до 3с) и уведомляет onDisconnect при разрыве.
   */
  async subscribeEvents(
    onEvent: (ev: AiStreamEvent) => void,
    onDisconnect?: () => void
  ): Promise<() => void> {
    const token = await resolveAccessToken();
    if (!token || typeof window === 'undefined') return () => {};

    const ws = new WebSocket(buildWsUrl(), 'graphql-transport-ws');
    const subId = `ai-sub-${Date.now()}`;
    await awaitWsConnection({ ws, token, subId, onEvent, onDisconnect });
    return createWsCleanup(ws, subId);
  },
};
