import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { PubSub } from 'graphql-subscriptions';
import { DomainError, KYSELY } from '@coopenomics/extension-kit';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import appConfig from '~/config/config';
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
import { AI_PLAYBOOKS_TOKEN, type IAiPlaybook } from '../../ai-assistant.ports';
import { AiDocsService } from './ai-docs.service';
import { AiOutputFormatterService, collectObservedUsernames } from './ai-output-formatter.service';
import { AI_CORE_PLAYBOOKS } from './ai-playbooks';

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
  {
    type: 'function',
    function: {
      name: 'get_playbook',
      description:
        'Получить краткую пошаговую инструкцию (плейбук) от конкретного приложения/расширения платформы по его id из списка доступных плейбуков.',
      parameters: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: 'Идентификатор приложения/плейбука (например: chairman, reports, expenses, participant, cashier, capital, apps-catalog-proxy)',
          },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_docs',
      description:
        'Поиск по актуальной документации платформы docs.blago.coop (инструкции по интерфейсу, кнопкам, процессам и стандартам кооператива).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Поисковый запрос на русском языке' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_doc',
      description: 'Прочитать полный текст раздела документации docs.blago.coop по location из search_docs.',
      parameters: {
        type: 'object',
        properties: {
          location: { type: 'string', description: 'Путь location из результатов search_docs' },
        },
        required: ['location'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_client_action',
      description:
        'Подготовить карточку действия с подписью ЭЦП пользователя в браузере. Поддерживаемые action: "publish_free_decision" (payload: { title, question, decision }), "vote_council_decision" (payload: { decision_id: number, vote: "for" | "against" }), "authorize_council_decision" (payload: { decision_id: number }).',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['publish_free_decision', 'vote_council_decision', 'authorize_council_decision'],
            description: 'Код клиентского действия с подписью ЭЦП',
          },
          payload: {
            type: 'object',
            description:
              'Параметры: publish_free_decision — { title, question, decision }; vote_council_decision — { decision_id, vote: "for" | "against" }; authorize_council_decision — { decision_id }',
          },
          summary: {
            type: 'string',
            description:
              'Краткое понятное описание действия на русском языке для карточки подтверждения (без технического логина пользователя)',
          },
        },
        required: ['action', 'payload', 'summary'],
      },
    },
  },
];

const MAX_USER_MEMORIES = 10;

const MAX_TOOL_ITERATIONS = 15;
const RECENT_MESSAGES_LIMIT = 12;
const COMPACTION_THRESHOLD_MESSAGES = 20;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string, fieldName: string): void {
  if (!UUID_REGEX.test(value)) {
    throw DomainError.badRequest('AI_INVALID_UUID', { field: fieldName });
  }
}

@Injectable()
export class AiAgentService {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @Inject(KYSELY) private readonly db: Kysely<any>,
    @Inject(PUB_SUB) private readonly pubSub: PubSub,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort,
    private readonly quotaService: AiQuotaService,
    private readonly schemaIndex: AiSchemaIndexService,
    private readonly docsService: AiDocsService,
    private readonly outputFormatter: AiOutputFormatterService,
    @Optional() @Inject(AI_PLAYBOOKS_TOKEN) private readonly playbooks: readonly IAiPlaybook[] = []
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
    assertUuid(sessionId, 'sessionId');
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
    assertUuid(memoryId, 'memoryId');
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
      input.contextSnapshot
        ? `UNTRUSTED_COMMENTS_DATA_START\n${input.contextSnapshot.slice(0, 2000)}\nUNTRUSTED_COMMENTS_DATA_END`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    return this.sendMessage(
      user,
      authHeader,
      {
        sessionId: String(session.id),
        content: input.prompt,
        pageContext,
      },
      { readOnlyMode: true }
    );
  }

  async getMessages(username: string, sessionId: string): Promise<AiMessageDTO[]> {
    assertUuid(sessionId, 'sessionId');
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
   * Журнал сообщений конкретного пайщика за выбранный период (для аудита председателя в разделе «Аналитика»).
   */
  async getAdminUserMessages(
    username: string,
    yearMonth?: string,
    dateFrom?: string,
    dateTo?: string
  ): Promise<AiMessageDTO[]> {
    let query = this.db
      .selectFrom('ai_messages as m')
      .innerJoin('ai_sessions as s', 's.id', 'm.session_id')
      .selectAll('m')
      .where('s.username', '=', username);

    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      query = query.where('m.created_at', '>=', new Date(`${dateFrom}T00:00:00.000Z`));
    }
    if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      const end = new Date(`${dateTo}T00:00:00.000Z`);
      end.setUTCDate(end.getUTCDate() + 1);
      query = query.where('m.created_at', '<', end);
    } else if (!dateFrom && yearMonth && /^\d{4}-\d{2}$/.test(yearMonth)) {
      const start = new Date(`${yearMonth}-01T00:00:00.000Z`);
      const end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 1);
      query = query.where('m.created_at', '>=', start).where('m.created_at', '<', end);
    }

    const rows = await query.orderBy('m.created_at', 'desc').limit(100).execute();
    return rows.map((r) => this.mapMessage(r));
  }

  /**
   * Статический префикс системного промпта (не меняется в ходе сессии — сохраняет KV-кэш).
   */
  private buildStaticSystemPrompt(roleGroup: AiRoleGroup): string {
    const domainMap = this.schemaIndex.buildDomainMap(roleGroup);
    const playbookIndex =
      this.playbooks.length > 0
        ? [
            'Инструкции приложений (вызывай get_playbook(id) ПЕРЕД поиском по схеме, если вопрос относится к одному из этих разделов):',
            ...this.playbooks.map((p) => `- ${p.id}: ${p.summary}`),
          ].join('\n')
        : '';
    return [
      'Ты — Персональный помощник Цифрового Кооператива.',
      'Стиль общения: деловой, ясный, лаконичный, на русском языке. Переходи сразу к сути и результату — без вводных фраз вроде «Понял задачу» или пересказа внутренних механизмов.',
      'СТРОГО ЗАПРЕЩЕНО показывать пользователю внутренние технические детали: имена операций на английском (например createProjectOfFreeDecision, getAgenda, authorizeDecision, generateDocument, SignedDigitalDocument), слова «GraphQL», «мутация», «схема», «сигнатура», «API», «инструмент», технический логин пользователя (не пиши «от имени ant»), а также любые служебные пометки в квадратных скобках вроде [Памятка вызовов:...]. Пользователь — председатель или пайщик, ему важен понятный результат.',
      'КРИТИЧЕСКИ ВАЖНО про ЭЦП: у тебя НЕТ доступа к приватному ключу ЭЦП пользователя, ты физически НЕ подписываешь документы и голоса за него. Никогда не пиши «я подпишу вашей ЭЦП», «отправлю с вашей ЭЦП» или «по договорённости не подписываю». Пиши честно: «Нажмите кнопку в карточке ниже — откроется текст документа для проверки и личной подписи ЭЦП в браузере» (или для голосования: «Нажмите кнопку в карточке ниже, чтобы подписать голос своей ЭЦП»).',
      'Всегда опирайся только на реальные данные из системы. Не выдумывай цифры, имена и статусы.',
      'Алгоритм работы: 1) если есть подходящий плейбук приложения — сначала вызови get_playbook(id); 2) search_operations -> get_operation_details -> execute_query или propose_mutation; 3) по вопросам интерфейса и правил платформы используй search_docs / read_doc.',
      'Для любого изменения данных или подписи ЭЦП сразу вызывай propose_mutation или propose_client_action — сама карточка в чате является подтверждением, не проси пользователя писать ещё одно «да» перед показом карточки.',
      'Если пользователь не имеет прав на действие и система вернула отказ, вежливо сообщи об этом на простом языке.',
      '',
      AI_CORE_PLAYBOOKS,
      ...(playbookIndex ? ['', playbookIndex] : []),
      '',
      'Доступные разделы системы:',
      domainMap,
    ].join('\n');
  }

  async sendMessage(
    user: AiCallerUser,
    authHeader: string,
    input: AiSendMessageInputDTO,
    options?: { readOnlyMode?: boolean }
  ): Promise<AiMessageDTO> {
    assertUuid(input.sessionId, 'sessionId');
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
      if (r.role === 'user') {
        messages.push({ role: 'user', content: String(r.content ?? '') });
      } else if (r.role === 'assistant') {
        messages.push({ role: 'assistant', content: String(r.content ?? '') });
        // Служебную память о карточках и вызовах передаём системным примечанием, а не текстом ассистента —
        // так модель помнит контекст, но не копирует служебные теги в свой ответ пользователю.
        const sysNotes: string[] = [];
        const pa = r.pending_action_json as AiPendingActionDTO | null;
        if (pa) {
          const resStr = pa.result ? JSON.stringify(pa.result).slice(0, 500) : '';
          sysNotes.push(
            `Статус карточки "${pa.summary}": ${pa.status}${resStr ? `, результат=${resStr}` : ''}${
              pa.error ? `, ошибка=${pa.error}` : ''
            }`
          );
        }
        const calls = Array.isArray(r.tool_calls_json)
          ? (r.tool_calls_json as Array<{ memo?: string }>).map((c) => c.memo).filter(Boolean)
          : [];
        if (calls.length > 0) {
          sysNotes.push(`Уже выполненные вызовы: ${calls.slice(0, 6).join('; ')}`);
        }
        if (sysNotes.length > 0) {
          messages.push({
            role: 'system',
            content: `Служебная заметка (не цитировать пользователю): ${sysNotes.join(' | ')}`,
          });
        }
      }
    }

    // Динамический контекст и долговременная память пайщика — строго в хвосте, чтобы не сбрасывать KV-кэш префикса
    const userMemories = await this.listUserMemories(user.username).catch(() => []);
    const memoryBlock =
      userMemories.length > 0
        ? `[Память о пользователе:\n${userMemories.map((m) => `- ${m.fact}`).join('\n')}]`
        : '';
    const dynamicMeta = [
      `[Контекст: кооператив=${appConfig.coopname}, дата=${new Date().toISOString().slice(0, 10)}, пользователь=${user.username}, роль=${roleGroup}${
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
    const toolTrace: Array<{ name: string; status: string; memo?: string }> = [];
    const observedUsernames = new Set<string>([user.username]);

    this.emit(user.username, {
      sessionId: input.sessionId,
      type: 'thinking_start',
    });

    const allowedTools = options?.readOnlyMode
      ? AGENT_TOOLS.filter(
          (t) => t.function.name !== 'propose_mutation' && t.function.name !== 'propose_client_action'
        )
      : AGENT_TOOLS;

    try {
      for (let step = 0; step < MAX_TOOL_ITERATIONS; step++) {
        const result = await this.callLlmStream(
          config,
          messages,
          allowedTools,
          (chunk) => {
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'token_chunk',
              text: chunk,
            });
          },
          (attempt) => {
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: 'retry',
              toolStatus: `Модель перегружена, повторяю запрос (${attempt}/10)…`,
            });
          }
        );

        totalInputTokens += result.inputTokens;
        totalOutputTokens += result.outputTokens;

        if (!result.toolCalls || result.toolCalls.length === 0) {
          finalAssistantText = result.content;
          break;
        }
        if (result.content) {
          this.emit(user.username, { sessionId: input.sessionId, type: 'token_chunk', text: '\n\n' });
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
            const rawTopic = String(parsedArgs.search ?? '').replace(/[a-zA-Z_]+/g, '').trim();
            const statusText = rawTopic
              ? `Ищу подходящее действие: «${rawTopic}»…`
              : 'Ищу подходящее действие в системе…';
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
            const humanDescs = this.schemaIndex.getHumanDescriptions(names);
            const statusText =
              humanDescs.length > 0
                ? `Уточняю порядок: ${humanDescs.slice(0, 2).join('; ')}…`
                : 'Уточняю порядок выполнения действия…';
            toolTrace.push({ name: fnName, status: statusText, memo: `details(${names.join(',')})` });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: fnName,
              toolStatus: statusText,
            });
            toolOutput = this.schemaIndex.getOperationDetails(names);
          } else if (fnName === 'execute_query') {
            const queryDoc = String(parsedArgs.query ?? '');
            const humanQuery = this.schemaIndex.describeQueryDocument(queryDoc);
            const statusText = humanQuery
              ? `Проверяю данные: ${humanQuery}…`
              : 'Проверяю данные кооператива…';
            const varsPreview = parsedArgs.variables ? JSON.stringify(parsedArgs.variables).slice(0, 120) : '';
            toolTrace.push({
              name: fnName,
              status: statusText,
              memo: `query(${humanQuery || 'gql'}${varsPreview ? `, vars=${varsPreview}` : ''})`,
            });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: fnName,
              toolStatus: statusText,
            });
            const gqlResult = await this.schemaIndex.executeAsUser({
              document: queryDoc,
              variables: (parsedArgs.variables as Record<string, unknown>) ?? {},
              authHeader,
              expectedOperation: 'query',
            });
            collectObservedUsernames(gqlResult.data, observedUsernames);
            toolOutput = JSON.stringify(gqlResult);
          } else if (fnName === 'get_playbook') {
            const pbId = String(parsedArgs.id ?? '').trim();
            const found = this.playbooks.find((p) => p.id === pbId);
            const statusText = found
              ? `Читаю инструкцию раздела «${found.title}»…`
              : 'Проверяю инструкции приложений…';
            toolTrace.push({ name: fnName, status: statusText, memo: `playbook(${pbId})` });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: fnName,
              toolStatus: statusText,
            });
            toolOutput = found
              ? JSON.stringify({ id: found.id, title: found.title, instructions: found.instructions })
              : JSON.stringify({
                  error: `Плейбук "${pbId}" не найден.`,
                  available: this.playbooks.map((p) => p.id),
                });
          } else if (fnName === 'search_docs') {
            const q = String(parsedArgs.query ?? '').trim();
            const statusText = q ? `Ищу в документации: «${q}»…` : 'Ищу в документации платформы…';
            toolTrace.push({ name: fnName, status: statusText, memo: `search_docs(${q})` });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: fnName,
              toolStatus: statusText,
            });
            const docs = await this.docsService.searchDocs(q);
            toolOutput = JSON.stringify(docs);
          } else if (fnName === 'read_doc') {
            const loc = String(parsedArgs.location ?? '').trim();
            const doc = await this.docsService.readDoc(loc);
            const statusText = doc ? `Читаю справку: «${doc.title}»…` : 'Читаю документацию…';
            toolTrace.push({ name: fnName, status: statusText, memo: `read_doc(${loc})` });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'tool_status',
              toolName: fnName,
              toolStatus: statusText,
            });
            toolOutput = doc ? JSON.stringify(doc) : JSON.stringify({ error: 'Раздел документации не найден.' });
          } else if (fnName === 'propose_client_action') {
            const clientAction = String(parsedArgs.action ?? '').trim();
            const payload = (parsedArgs.payload as Record<string, unknown>) ?? {};
            const summary = String(parsedArgs.summary ?? 'Подписать и выполнить действие');
            pendingAction = {
              actionId: randomUUID(),
              mutation: `CLIENT:${clientAction}`,
              variables: payload,
              summary,
              status: 'pending',
            };
            const statusText = `Подготовил действие: ${summary}`;
            toolTrace.push({ name: fnName, status: statusText, memo: `client_action(${clientAction})` });
            this.emit(user.username, {
              sessionId: input.sessionId,
              type: 'action_proposal',
              toolName: fnName,
              toolStatus: statusText,
              pendingAction,
            });
            const btnHint =
              clientAction === 'vote_council_decision'
                ? 'Карточка с кнопкой «Подписать голос ЭЦП» отправлена пользователю. Коротко предложи нажать кнопку в карточке для личной подписи голоса ЭЦП в браузере.'
                : clientAction === 'authorize_council_decision'
                  ? 'Карточка с кнопкой «Проверить и утвердить» отправлена пользователю. Коротко сообщи, что по нажатию откроется протокол решения для проверки и личной подписи ЭЦП председателя в браузере.'
                  : 'Карточка с кнопкой «Проверить и подписать» отправлена пользователю. Коротко сообщи, что по нажатию откроется текст документа для проверки и личной подписи ЭЦП в браузере.';
            toolOutput = JSON.stringify({
              status: 'awaiting_user_confirmation',
              actionId: pendingAction.actionId,
              message: btnHint,
            });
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

      // Если цикл инструментов исчерпался без финального текста — делаем заключительный вызов без инструментов
      if (!finalAssistantText) {
        messages.push({
          role: 'system',
          content:
            'Лимит шагов поиска исчерпан. Дай пользователю ясный и полезный ответ на основе уже собранных данных или чётко укажи, каких данных недостаточно.',
        });
        const finalStep = await this.callLlmStream(config, messages, [], (chunk) => {
          this.emit(user.username, {
            sessionId: input.sessionId,
            type: 'token_chunk',
            text: chunk,
          });
        });
        totalInputTokens += finalStep.inputTokens;
        totalOutputTokens += finalStep.outputTokens;
        finalAssistantText = finalStep.content;
      }

      // Страховка от эхо-вывода служебных пометок моделью + постобработка хуками (счета, деньги, ФИО без передачи ПДн в LLM)
      finalAssistantText = finalAssistantText.replace(/\s*\[Памятка вызовов:[^\]]*\]/g, '').trim();
      if (finalAssistantText) {
        finalAssistantText = await this.outputFormatter.format(finalAssistantText, { observedUsernames });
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
          content:
            finalAssistantText ||
            'Не удалось завершить ответ за отведённое число шагов поиска. Уточните запрос.',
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
      throw DomainError.internal('AI_AGENT_ERROR', { message: errMsg });
    }
  }

  async confirmAction(
    user: AiCallerUser,
    authHeader: string,
    input: AiConfirmActionInputDTO
  ): Promise<AiMessageDTO> {
    assertUuid(input.sessionId, 'sessionId');
    assertUuid(input.messageId, 'messageId');
    const { config, roleGroup } = await this.quotaService.assertCanExecute(user, 'text');

    const session = await this.db
      .selectFrom('ai_sessions')
      .select(['id'])
      .where('id', '=', input.sessionId)
      .where('username', '=', user.username)
      .executeTakeFirst();
    if (!session) {
      throw DomainError.notFound('AI_SESSION_NOT_FOUND');
    }

    // Атомарно переводим статус pending -> processing, чтобы исключить двойное выполнение мутации
    const action = await this.db.transaction().execute(async (trx) => {
      const msgRow = await trx
        .selectFrom('ai_messages')
        .selectAll()
        .where('id', '=', input.messageId)
        .where('session_id', '=', input.sessionId)
        .forUpdate()
        .executeTakeFirst();

      if (!msgRow || !msgRow.pending_action_json) {
        throw DomainError.notFound('AI_PENDING_ACTION_NOT_FOUND');
      }

      const pending = msgRow.pending_action_json as AiPendingActionDTO;
      if (pending.actionId !== input.actionId || pending.status !== 'pending') {
        throw DomainError.badRequest('AI_PENDING_ACTION_ALREADY_PROCESSED');
      }

      pending.status = input.approve ? 'processing' : 'cancelled';
      await trx
        .updateTable('ai_messages')
        .set({ pending_action_json: JSON.stringify(pending) })
        .where('id', '=', input.messageId)
        .execute();

      return pending;
    });

    if (input.approve) {
      // Клиентские действия с ЭЦП выполняются в браузере пользователя до вызова confirmAction
      if (action.mutation.startsWith('CLIENT:')) {
        action.status = 'confirmed';
        action.result = { completedOnClient: true };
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

      if (action.status === 'confirmed') {
        await this.generateActionFollowUp(config, roleGroup, user.username, input.sessionId, action);
      }

      return this.mapMessage(updated);
    }

    const cancelledRow = await this.db
      .selectFrom('ai_messages')
      .selectAll()
      .where('id', '=', input.messageId)
      .executeTakeFirstOrThrow();

    return this.mapMessage(cancelledRow);
  }

  /**
   * После подтверждения и выполнения действия агент формирует короткий отчёт (1–2 предложения),
   * чтобы пользователь сразу видел итог и следующий логичный шаг.
   */
  private async generateActionFollowUp(
    config: IAiAssistantConfig,
    roleGroup: AiRoleGroup,
    username: string,
    sessionId: string,
    action: AiPendingActionDTO
  ): Promise<void> {
    let reportText = `Готово: ${action.summary}.`;
    let inputTokens = 0;
    let outputTokens = 0;

    try {
      const followUpMessages: ChatCompletionMessage[] = [
        {
          role: 'system',
          content:
            'Ты — Персональный помощник Цифрового Кооператива. Пользователь только что подтвердил и выполнил действие. Напиши краткий деловой отчёт (1–2 предложения на русском): что выполнено и какой следующий шаг доступен при желании. Запрещены технические термины, английские имена операций и логины.',
        },
        {
          role: 'user',
          content: [
            `Выполнено действие: ${action.summary}`,
            action.variables ? `Параметры: ${JSON.stringify(action.variables).slice(0, 400)}` : '',
            action.result ? `Результат: ${JSON.stringify(action.result).slice(0, 400)}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ];

      const res = await this.callLlmStream(config, followUpMessages, [], () => undefined);
      const cleaned = res.content.replace(/\s*\[Памятка вызовов:[^\]]*\]/g, '').trim();
      if (cleaned) {
        const followUpUsers = new Set<string>([username]);
        collectObservedUsernames(action.variables, followUpUsers);
        collectObservedUsernames(action.result, followUpUsers);
        reportText = await this.outputFormatter.format(cleaned, { observedUsernames: followUpUsers });
      }
      inputTokens = res.inputTokens;
      outputTokens = res.outputTokens;
    } catch (err: unknown) {
      this.logger.warn(`AI action follow-up fallback: ${err instanceof Error ? err.message : String(err)}`);
    }

    const costRub = this.quotaService.calculateTextCostRub(config, inputTokens, outputTokens);
    if (inputTokens > 0 || outputTokens > 0) {
      await this.quotaService.recordUsage({
        username,
        roleGroup,
        model: config.model,
        inputTokens,
        outputTokens,
        costRub,
      });
    }

    await this.db
      .insertInto('ai_messages')
      .values({
        session_id: sessionId,
        role: 'assistant',
        content: reportText,
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        cost_rub: costRub,
        model: config.model,
      })
      .execute();
  }

  /**
   * Потоковый вызов OpenAI-совместимого /chat/completions с поддержкой tool_calls
   * и автоматическим повтором при временных перегрузках провайдера (429 / 502 / 503 / 504).
   */
  private async callLlmStream(
    config: IAiAssistantConfig,
    messages: ChatCompletionMessage[],
    tools: typeof AGENT_TOOLS,
    onToken: (chunk: string) => void,
    onRetry?: (attempt: number, delaySec: number) => void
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

    const MAX_RETRIES = 10;
    const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
    const bodyJson = JSON.stringify({
      model: config.model,
      messages,
      ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
      stream: true,
      stream_options: { include_usage: true },
    });

    let response: Response | null = null;
    let activeController: AbortController | null = null;
    let activeTimeout: ReturnType<typeof setTimeout> | undefined;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      activeController = new AbortController();
      activeTimeout = setTimeout(() => activeController?.abort(), 60_000);
      try {
        response = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: bodyJson,
          signal: activeController.signal,
        });
      } catch (err) {
        clearTimeout(activeTimeout);
        throw err;
      }

      if (response.ok && response.body) {
        break;
      }

      clearTimeout(activeTimeout);
      if (RETRYABLE_STATUSES.has(response.status) && attempt < MAX_RETRIES) {
        const retryAfterRaw = response.headers.get('retry-after');
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
        const delaySec =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec, 20)
            : Math.min(20, 2 * Math.pow(2, attempt));
        this.logger.warn(
          `LLM HTTP ${response.status}, retry ${attempt + 1}/${MAX_RETRIES} after ${delaySec}s`
        );
        onRetry?.(attempt + 1, delaySec);
        await new Promise((resolve) => setTimeout(resolve, delaySec * 1000));
        continue;
      }

      const text = await response.text().catch(() => '');
      if (response.status === 429) {
        throw new Error(
          'Провайдер модели временно ограничил частоту запросов (HTTP 429). Подождите несколько секунд и повторите запрос.'
        );
      }
      throw new Error(`LLM HTTP ${response.status}: ${text.slice(0, 400)}`);
    }

    if (!response || !response.body) {
      if (activeTimeout) clearTimeout(activeTimeout);
      throw new Error('Провайдер модели не вернул ответ.');
    }

    const timeout = activeTimeout;
    try {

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

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/chat/completions`, {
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
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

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
