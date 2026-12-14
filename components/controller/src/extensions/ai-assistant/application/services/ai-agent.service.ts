import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { PubSub } from 'graphql-subscriptions';
import { DomainError, KYSELY } from '@coopenomics/extension-kit';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import { PUB_SUB } from '~/infrastructure/pubsub/pubsub.module';
import type { IAiAssistantConfig } from '../../ai-assistant.config';
import type {
  AiConfirmActionInputDTO,
  AiCreateSessionInputDTO,
  AiInvokeMentionInputDTO,
  AiMessageDTO,
  AiPendingActionDTO,
  AiSendMessageInputDTO,
  AiSessionDTO,
  AiStreamEventDTO,
  AiUserMemoryDTO,
} from '../dto/ai-assistant.dto';
import { AiQuotaService, type AiCallerUser, type AiRoleGroup } from './ai-quota.service';
import { AiSchemaIndexService } from './ai-schema-index.service';

export function aiAssistantStreamTopic(username: string): string {
  return `aiAssistantStream:${username}`;
}

interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'search_operations',
      description:
        'Поиск доступных GraphQL-операций кооператива по типу (query или mutation), домену и ключевым словам. Вызывай первым шагом, чтобы узнать точные имена методов.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['query', 'mutation'], description: 'Тип операции' },
          domain: { type: 'string', description: 'Код домена из карты доменов (например: capital, chairman, accounts, wallet)' },
          search: { type: 'string', description: 'Ключевые слова на русском или английском' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_operation_details',
      description:
        'Получить полную GraphQL-сигнатуру (аргументы, input-типы и возвращаемые поля) для 1–3 выбранных операций.',
      parameters: {
        type: 'object',
        properties: {
          names: {
            type: 'array',
            items: { type: 'string' },
            description: 'Список точных имён операций из search_operations',
          },
        },
        required: ['names'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'execute_query',
      description:
        'Выполнить GraphQL-запрос на чтение (только query) от имени текущего пайщика с его правами доступа.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Валидный GraphQL query документ' },
          variables: { type: 'object', description: 'Переменные GraphQL-запроса' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_mutation',
      description:
        'Предложить пользователю выполнить изменение данных (GraphQL mutation). Мутация НЕ выполняется сразу — пользователь увидит карточку с кнопкой «Подтвердить».',
      parameters: {
        type: 'object',
        properties: {
          mutation: { type: 'string', description: 'Валидный GraphQL mutation документ' },
          variables: { type: 'object', description: 'Переменные GraphQL-мутации' },
          summary: { type: 'string', description: 'Краткое понятное описание действия на русском языке для карточки подтверждения' },
        },
        required: ['mutation', 'summary'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_user_memory',
      description:
        'Сохранить короткий полезный факт или предпочтение пользователя между сессиями (например: предпочитает краткие таблицы, адрес доставки на Столе заказов). Используй только по просьбе пользователя или при явном долговременном предпочтении.',
      parameters: {
        type: 'object',
        properties: {
          fact: { type: 'string', description: 'Короткий факт на русском языке (до 200 символов)' },
        },
        required: ['fact'],
      },
    },
  },
];

const MAX_USER_MEMORIES = 10;

const MAX_TOOL_ITERATIONS = 8;
const RECENT_MESSAGES_LIMIT = 12;
const COMPACTION_THRESHOLD_MESSAGES = 20;

@Injectable()
export class AiAgentService {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @Inject(KYSELY) private readonly db: Kysely<any>,
    @Inject(PUB_SUB) private readonly pubSub: PubSub,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort,
    private readonly quotaService: AiQuotaService,
    private readonly schemaIndex: AiSchemaIndexService
  ) {
    this.logger.setContext(AiAgentService.name);
  }

  private emit(username: string, event: AiStreamEventDTO): void {
    void this.pubSub.publish(aiAssistantStreamTopic(username), {
      aiAssistantEvents: event,
    });
  }

  private mapSession(row: Record<string, unknown>): AiSessionDTO {
    return {
      id: String(row.id),
      username: String(row.username),
      title: String(row.title),
      contextType: String(row.context_type ?? 'global'),
      contextId: row.context_id ? String(row.context_id) : null,
      createdAt: new Date(String(row.created_at)),
      updatedAt: new Date(String(row.updated_at)),
    };
  }

  private mapMessage(row: Record<string, unknown>): AiMessageDTO {
    return {
      id: String(row.id),
      sessionId: String(row.session_id),
      role: String(row.role),
      content: String(row.content ?? ''),
      toolCalls: row.tool_calls_json ?? null,
      pendingAction: (row.pending_action_json as AiPendingActionDTO | null) ?? null,
      inputTokens: Number(row.input_tokens ?? 0),
      outputTokens: Number(row.output_tokens ?? 0),
      audioSeconds: Number(row.audio_seconds ?? 0),
      costRub: Number(row.cost_rub ?? 0),
      model: row.model ? String(row.model) : null,
      createdAt: new Date(String(row.created_at)),
    };
  }

  async listSessions(username: string): Promise<AiSessionDTO[]> {
    const rows = await this.db
      .selectFrom('ai_sessions')
      .selectAll()
      .where('username', '=', username)
      .orderBy('updated_at', 'desc')
      .limit(50)
      .execute();
    return rows.map((r) => this.mapSession(r));
  }

  async createSession(username: string, input?: AiCreateSessionInputDTO): Promise<AiSessionDTO> {
    const row = await this.db
      .insertInto('ai_sessions')
      .values({
        username,
        title: input?.title?.trim() || 'Новый диалог',
        context_type: input?.contextType || 'global',
        context_id: input?.contextId || null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return this.mapSession(row);
  }

  async deleteSession(username: string, sessionId: string): Promise<boolean> {
    const res = await this.db
      .deleteFrom('ai_sessions')
      .where('id', '=', sessionId)
      .where('username', '=', username)
      .executeTakeFirst();
    return Number(res.numDeletedRows ?? 0) > 0;
  }

  async listUserMemories(username: string): Promise<AiUserMemoryDTO[]> {
    const rows = await this.db
      .selectFrom('ai_user_memory')
      .select(['id', 'fact', 'updated_at'])
      .where('username', '=', username)
      .orderBy('updated_at', 'desc')
      .limit(MAX_USER_MEMORIES)
      .execute();
    return rows.map((r) => ({
      id: String(r.id),
      fact: String(r.fact),
      updatedAt: new Date(String(r.updated_at)),
    }));
  }

  async saveUserMemory(username: string, rawFact: string): Promise<AiUserMemoryDTO> {
    const fact = rawFact.trim().slice(0, 500);
    if (!fact) {
      throw DomainError.badRequest('AI_MEMORY_FACT_EMPTY');
    }

    const existing = await this.listUserMemories(username);
    // Если достигнут лимит записей — удаляем самую старую
    if (existing.length >= MAX_USER_MEMORIES) {
      const oldest = existing[existing.length - 1];
      await this.db.deleteFrom('ai_user_memory').where('id', '=', oldest.id).execute();
    }

    const row = await this.db
      .insertInto('ai_user_memory')
      .values({ username, fact })
      .returning(['id', 'fact', 'updated_at'])
      .executeTakeFirstOrThrow();

    return {
      id: String(row.id),
      fact: String(row.fact),
      updatedAt: new Date(String(row.updated_at)),
    };
  }

  async deleteUserMemory(username: string, memoryId: string): Promise<boolean> {
    const res = await this.db
      .deleteFrom('ai_user_memory')
      .where('id', '=', memoryId)
      .where('username', '=', username)
      .executeTakeFirst();
    return Number(res.numDeletedRows ?? 0) > 0;
  }

  /**
   * Контекстный вызов @ai по @упоминанию из внешних приложений (например, из комментариев Благороста).
   * Находит или создаёт привязанную к сущности сессию и исполняет команду строго с JWT автора комментария.
   */
  async invokeMention(
    user: AiCallerUser,
    authHeader: string,
    input: AiInvokeMentionInputDTO
  ): Promise<AiMessageDTO> {
    let session = await this.db
      .selectFrom('ai_sessions')
      .selectAll()
      .where('username', '=', user.username)
      .where('context_type', '=', input.contextType)
      .where('context_id', '=', input.contextId)
      .orderBy('updated_at', 'desc')
      .executeTakeFirst();

    if (!session) {
      session = await this.db
        .insertInto('ai_sessions')
        .values({
          username: user.username,
          title: `@ai: ${input.contextType} #${input.contextId}`,
          context_type: input.contextType,
          context_id: input.contextId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    }

    const pageContext = [
      `entity=${input.contextType}:${input.contextId}`,
      input.contextSnapshot ? `snapshot=${input.contextSnapshot.slice(0, 2000)}` : '',
    ]
      .filter(Boolean)
      .join('; ');

    return this.sendMessage(user, authHeader, {
      sessionId: String(session.id),
      content: input.prompt,
      pageContext,
    });
  }

  async getMessages(username: string, sessionId: string): Promise<AiMessageDTO[]> {
    const session = await this.db
      .selectFrom('ai_sessions')
      .select(['id'])
      .where('id', '=', sessionId)
      .where('username', '=', username)
      .executeTakeFirst();
    if (!session) {
      throw DomainError.notFound('AI_SESSION_NOT_FOUND');
    }

    const rows = await this.db
      .selectFrom('ai_messages')
      .selectAll()
      .where('session_id', '=', sessionId)
      .orderBy('created_at', 'asc')
      .execute();
    return rows.map((r) => this.mapMessage(r));
  }

  /**
   * Статический префикс системного промпта (не меняется в ходе сессии — сохраняет KV-кэш).
   */
  private buildStaticSystemPrompt(roleGroup: AiRoleGroup): string {
    const domainMap = this.schemaIndex.buildDomainMap(roleGroup);
    return [
      'Ты — @ai, встроенный персональный помощник Цифрового Кооператива.',
      'Отвечай кратко, точно, на русском языке, используй Markdown-таблицы и списки там, где это удобно.',
      'Всегда опирайся только на реальные данные, полученные через GraphQL-инструменты. Не выдумывай цифры, имена или статусы.',
      'Порядок работы с данными: 1) search_operations -> 2) get_operation_details -> 3) execute_query.',
      'Для любого изменения данных (создание, редактирование, оформление заказа) НИКОГДА не пытайся выполнить мутацию через execute_query — всегда используй propose_mutation, чтобы пользователь подтвердил действие.',
      'Если пользователь не имеет прав на операцию и сервер вернул ошибку доступа, вежливо сообщи об этом.',
      '',
      'Доступные домены GraphQL:',
      domainMap,
    ].join('\n');
  }

  async sendMessage(
    user: AiCallerUser,
    authHeader: string,
    input: AiSendMessageInputDTO
  ): Promise<AiMessageDTO> {
    const { config, roleGroup } = await this.quotaService.assertCanExecute(user, 'text');

    const session = await this.db
      .selectFrom('ai_sessions')
      .selectAll()
      .where('id', '=', input.sessionId)
      .where('username', '=', user.username)
      .executeTakeFirst();

    if (!session) {
      throw DomainError.notFound('AI_SESSION_NOT_FOUND');
    }

    const userContent = input.content.trim();
    if (!userContent) {
      throw DomainError.badRequest('AI_MESSAGE_EMPTY');
    }

    // Сохраняем сообщение пользователя
    await this.db
      .insertInto('ai_messages')
      .values({
        session_id: input.sessionId,
        role: 'user',
        content: userContent,
      })
      .execute();

    // Обновляем заголовок сессии по первому вопросу
    if (session.title === 'Новый диалог') {
      const autoTitle = userContent.length > 60 ? `${userContent.slice(0, 57)}...` : userContent;
      await this.db
        .updateTable('ai_sessions')
        .set({ title: autoTitle, updated_at: new Date() })
        .where('id', '=', input.sessionId)
        .execute();
    } else {
      await this.db
        .updateTable('ai_sessions')
        .set({ updated_at: new Date() })
        .where('id', '=', input.sessionId)
        .execute();
    }

    // Слой 1 (статический префикс) + Слой 2 (сводка + свежий хвост без сырых JSON-дампов прошлых ходов)
    const recentRows = await this.db
      .selectFrom('ai_messages')
      .selectAll()
      .where('session_id', '=', input.sessionId)
      .orderBy('created_at', 'desc')
      .limit(RECENT_MESSAGES_LIMIT)
      .execute();
    recentRows.reverse();

    const messages: ChatCompletionMessage[] = [
      { role: 'system', content: this.buildStaticSystemPrompt(roleGroup) },
    ];

    if (session.summary) {
      messages.push({
        role: 'system',
        content: `Сводка предыдущей части диалога:\n${String(session.summary)}`,
      });
    }

    const tail = recentRows.slice(0, -1); // все кроме только что вставленного
    for (const r of tail) {
      if (r.role === 'user' || r.role === 'assistant') {
        messages.push({ role: r.role, content: String(r.content ?? '') });
      }
    }

    // Динамический контекст и долговременная память пайщика — строго в хвосте, чтобы не сбрасывать KV-кэш префикса
    const userMemories = await this.listUserMemories(user.username).catch(() => []);
    const memoryBlock =
      userMemories.length > 0
        ? `[Память о пользователе:\n${userMemories.map((m) => `- ${m.fact}`).join('\n')}]`
        : '';
    const dynamicMeta = [
      `[Контекст: дата=${new Date().toISOString().slice(0, 10)}, пользователь=${user.username}, роль=${roleGroup}${
        input.pageContext ? `, страница=${input.pageContext}` : ''
      }]`,
      memoryBlock,
      userContent,
    ]
      .filter(Boolean)
      .join('\n');
    messages.push({ role: 'user', content: dynamicMeta });

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let finalAssistantText = '';
    let pendingAction: AiPendingActionDTO | null = null;
    const toolTrace: Array<{ name: string; status: string }> = [];

    this.emit(user.username, {
      sessionId: input.sessionId,
      type: 'thinking_start',
    });

    try {
      for (let step = 0; step < MAX_TOOL_ITERATIONS; step++) {
        const result = await this.callLlmStream(config, messages, (chunk) => {
          this.emit(user.username, {
            sessionId: input.sessionId,
            type: 'token_chunk',
            text: chunk,
          });
        });

        totalInputTokens += result.inputTokens;
        totalOutputTokens += result.outputTokens;

        if (!result.toolCalls || result.toolCalls.length === 0) {
          finalAssistantText = result.content;
          break;
        }

        // Добавляем ответ модели с вызовами инструментов в текущий цикл
        messages.push({
          role: 'assistant',
          content: result.content || null,
          tool_calls: result.toolCalls,
        });

        for (const tc of result.toolCalls) {
          const fnName = tc.function.name;
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
          } catch {
            parsedArgs = {};
          }

          let toolOutput = '';

          if (fnName === 'search_operations') {
            const statusText = `Ищу операции в схеме (${String(parsedArgs.search ?? parsedArgs.domain ?? 'все')})…`;
            toolTrace.push({ name: fnName, status: statusText });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: fnName,
              toolStatus: statusText,
            });
            const found = this.schemaIndex.searchOperations({
              kind: parsedArgs.kind as 'query' | 'mutation' | undefined,
              domain: parsedArgs.domain as string | undefined,
              search: parsedArgs.search as string | undefined,
              roleGroup,
            });
            toolOutput = JSON.stringify(found);
          } else if (fnName === 'get_operation_details') {
            const names = Array.isArray(parsedArgs.names) ? parsedArgs.names.map(String) : [];
            const statusText = `Читаю сигнатуру: ${names.join(', ')}…`;
            toolTrace.push({ name: fnName, status: statusText });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: fnName,
              toolStatus: statusText,
            });
            toolOutput = this.schemaIndex.getOperationDetails(names);
          } else if (fnName === 'execute_query') {
            const statusText = 'Читаю данные кооператива…';
            toolTrace.push({ name: fnName, status: statusText });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: fnName,
              toolStatus: statusText,
            });
            const gqlResult = await this.schemaIndex.executeAsUser({
              document: String(parsedArgs.query ?? ''),
              variables: (parsedArgs.variables as Record<string, unknown>) ?? {},
              authHeader,
              expectedOperation: 'query',
            });
            toolOutput = JSON.stringify(gqlResult);
          } else if (fnName === 'propose_mutation') {
            const mutation = String(parsedArgs.mutation ?? '');
            const variables = (parsedArgs.variables as Record<string, unknown>) ?? {};
            const summary = String(parsedArgs.summary ?? 'Выполнить действие');
            const astCheck = this.schemaIndex.validateAst(mutation, 'mutation');
            if (!astCheck.ok) {
              toolOutput = JSON.stringify({ error: astCheck.error });
            } else {
              pendingAction = {
                actionId: randomUUID(),
                mutation,
                variables,
                summary,
                status: 'pending',
              };
              const statusText = `Подготовлено действие: ${summary}`;
              toolTrace.push({ name: fnName, status: statusText });
              this.emit(user.username, {
                sessionId: input.sessionId,
                type: 'action_proposal',
                toolName: fnName,
                toolStatus: statusText,
                pendingAction,
              });
              toolOutput = JSON.stringify({
                status: 'awaiting_user_confirmation',
                actionId: pendingAction.actionId,
                message: 'Карточка подтверждения отправлена пользователю. Попроси нажать кнопку «Подтвердить».',
              });
            }
          } else if (fnName === 'save_user_memory') {
            const fact = String(parsedArgs.fact ?? '').trim();
            const statusText = 'Сохраняю факт в долговременную память…';
            toolTrace.push({ name: fnName, status: statusText });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: fnName,
              toolStatus: statusText,
            });
            try {
              const saved = await this.saveUserMemory(user.username, fact);
              toolOutput = JSON.stringify({ saved: true, id: saved.id, fact: saved.fact });
            } catch (memErr: unknown) {
              toolOutput = JSON.stringify({ error: memErr instanceof Error ? memErr.message : String(memErr) });
            }
          } else {
            toolOutput = JSON.stringify({ error: `Неизвестный инструмент: ${fnName}` });
          }

          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: toolOutput,
          });
        }
      }

      const costRub = this.quotaService.calculateTextCostRub(config, totalInputTokens, totalOutputTokens);
      await this.quotaService.recordUsage({
        username: user.username,
        roleGroup,
        model: config.model,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        costRub,
      });

      const savedRow = await this.db
        .insertInto('ai_messages')
        .values({
          session_id: input.sessionId,
          role: 'assistant',
          content: finalAssistantText || 'Готово.',
          tool_calls_json: toolTrace.length > 0 ? JSON.stringify(toolTrace) : null,
          pending_action_json: pendingAction ? JSON.stringify(pendingAction) : null,
          input_tokens: totalInputTokens,
          output_tokens: totalOutputTokens,
          cost_rub: costRub,
          model: config.model,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      const dto = this.mapMessage(savedRow);

      this.emit(user.username, {
        sessionId: input.sessionId,
        type: 'thinking_end',
      });
      this.emit(user.username, {
        sessionId: input.sessionId,
        type: 'done',
        messageId: dto.id,
        pendingAction: dto.pendingAction ?? null,
      });

      // Фоновое сжатие длинных сессий (Compaction), не блокирует ответ пользователю
      void this.maybeCompactSession(config, input.sessionId).catch((err) => {
        this.logger.warn(`AI session compaction skipped: ${String(err)}`);
      });

      return dto;
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.logger.error(`AI agent error: ${errMsg}`);
      this.emit(user.username, {
        sessionId: input.sessionId,
        type: 'error',
        error: errMsg,
      });
      throw DomainError.internal(`AI_AGENT_ERROR: ${errMsg}`);
    }
  }

  async confirmAction(
    user: AiCallerUser,
    authHeader: string,
    input: AiConfirmActionInputDTO
  ): Promise<AiMessageDTO> {
    const session = await this.db
      .selectFrom('ai_sessions')
      .select(['id'])
      .where('id', '=', input.sessionId)
      .where('username', '=', user.username)
      .executeTakeFirst();
    if (!session) {
      throw DomainError.notFound('AI_SESSION_NOT_FOUND');
    }

    const msgRow = await this.db
      .selectFrom('ai_messages')
      .selectAll()
      .where('id', '=', input.messageId)
      .where('session_id', '=', input.sessionId)
      .executeTakeFirst();

    if (!msgRow || !msgRow.pending_action_json) {
      throw DomainError.notFound('AI_PENDING_ACTION_NOT_FOUND');
    }

    const action = msgRow.pending_action_json as AiPendingActionDTO;
    if (action.actionId !== input.actionId || action.status !== 'pending') {
      throw DomainError.badRequest('AI_PENDING_ACTION_ALREADY_PROCESSED');
    }

    if (!input.approve) {
      action.status = 'cancelled';
    } else {
      const execResult = await this.schemaIndex.executeAsUser({
        document: action.mutation,
        variables: action.variables ?? {},
        authHeader,
        expectedOperation: 'mutation',
      });

      if (execResult.errors) {
        action.status = 'failed';
        action.error = JSON.stringify(execResult.errors).slice(0, 500);
      } else {
        action.status = 'confirmed';
        action.result = execResult.data ?? null;
      }
    }

    const updated = await this.db
      .updateTable('ai_messages')
      .set({ pending_action_json: JSON.stringify(action) })
      .where('id', '=', input.messageId)
      .returningAll()
      .executeTakeFirstOrThrow();

    return this.mapMessage(updated);
  }

  /**
   * Потоковый вызов OpenAI-совместимого /chat/completions с поддержкой tool_calls.
   */
  private async callLlmStream(
    config: IAiAssistantConfig,
    messages: ChatCompletionMessage[],
    onToken: (chunk: string) => void
  ): Promise<{
    content: string;
    toolCalls: ChatCompletionMessage['tool_calls'];
    inputTokens: number;
    outputTokens: number;
  }> {
    const baseUrl = config.base_url.replace(/\/+$/, '');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (config.api_key) {
      headers.Authorization = `Bearer ${config.api_key}`;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          messages,
          tools: AGENT_TOOLS,
          tool_choice: 'auto',
          stream: true,
          stream_options: { include_usage: true },
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const text = await response.text().catch(() => '');
        throw new Error(`LLM HTTP ${response.status}: ${text.slice(0, 400)}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let content = '';
      let inputTokens = 0;
      let outputTokens = 0;
      const toolCallsMap = new Map<
        number,
        { id: string; type: 'function'; function: { name: string; arguments: string } }
      >();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;

          let parsed: {
            choices?: Array<{
              delta?: {
                content?: string | null;
                tool_calls?: Array<{
                  index: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          try {
            parsed = JSON.parse(payload);
          } catch {
            continue;
          }

          if (parsed.usage) {
            inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
            outputTokens = parsed.usage.completion_tokens ?? outputTokens;
          }

          const delta = parsed.choices?.[0]?.delta;
          if (!delta) continue;

          if (delta.content) {
            content += delta.content;
            onToken(delta.content);
          }

          if (Array.isArray(delta.tool_calls)) {
            for (const tcDelta of delta.tool_calls) {
              const existing = toolCallsMap.get(tcDelta.index) ?? {
                id: tcDelta.id || `call_${tcDelta.index}`,
                type: 'function' as const,
                function: { name: '', arguments: '' },
              };
              if (tcDelta.id) existing.id = tcDelta.id;
              if (tcDelta.function?.name) existing.function.name += tcDelta.function.name;
              if (tcDelta.function?.arguments) existing.function.arguments += tcDelta.function.arguments;
              toolCallsMap.set(tcDelta.index, existing);
            }
          }
        }
      }

      // Если провайдер не вернул usage в потоке — приблизительная оценка по символам
      if (inputTokens === 0) {
        const approxChars = messages.reduce((acc, m) => acc + (m.content?.length ?? 0), 0);
        inputTokens = Math.ceil(approxChars / 3.5);
      }
      if (outputTokens === 0 && content.length > 0) {
        outputTokens = Math.ceil(content.length / 3.5);
      }

      const toolCalls = toolCallsMap.size > 0 ? Array.from(toolCallsMap.values()) : undefined;
      return { content, toolCalls, inputTokens, outputTokens };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Фоновое структурное сжатие (Compaction) старых сообщений длинной сессии.
   */
  private async maybeCompactSession(config: IAiAssistantConfig, sessionId: string): Promise<void> {
    const rows = await this.db
      .selectFrom('ai_messages')
      .select(['id', 'role', 'content'])
      .where('session_id', '=', sessionId)
      .orderBy('created_at', 'asc')
      .execute();

    if (rows.length < COMPACTION_THRESHOLD_MESSAGES) return;

    const toCompact = rows.slice(0, rows.length - RECENT_MESSAGES_LIMIT);
    const lastCompactedId = String(toCompact[toCompact.length - 1].id);

    const session = await this.db
      .selectFrom('ai_sessions')
      .select(['summary_upto_message_id', 'summary'])
      .where('id', '=', sessionId)
      .executeTakeFirst();

    if (session?.summary_upto_message_id === lastCompactedId) return;

    const transcript = toCompact
      .map((m) => `${m.role === 'user' ? 'Пользователь' : 'Агент'}: ${String(m.content).slice(0, 600)}`)
      .join('\n');

    const baseUrl = config.base_url.replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.api_key) headers.Authorization = `Bearer ${config.api_key}`;

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        messages: [
          {
            role: 'system',
            content:
              'Сожми историю диалога в краткую структурированную сводку на русском языке (до 8 пунктов). Обязательно сохрани точные ID, имена, суммы и принятые решения.',
          },
          { role: 'user', content: transcript },
        ],
        max_tokens: 500,
        temperature: 0,
      }),
    });

    if (!response.ok) return;
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const summary = data.choices?.[0]?.message?.content?.trim();
    if (!summary) return;

    await this.db
      .updateTable('ai_sessions')
      .set({ summary, summary_upto_message_id: lastCompactedId })
      .where('id', '=', sessionId)
      .execute();
  }
}
