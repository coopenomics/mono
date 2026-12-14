import { Inject, UseGuards } from '@nestjs/common';
import { Args, Context, Mutation, Query, Resolver, Subscription } from '@nestjs/graphql';
import {
  CurrentUser,
  DomainError,
  GqlJwtAuthGuard,
  RequireRight,
  RightsGuard,
} from '@coopenomics/extension-kit';
import { REALTIME_CHANNEL_PORT, type IRealtimeChannelPort } from '@coopenomics/innercoop';
import {
  AiAdminConfigDTO,
  AiAnalyticsFilterInputDTO,
  AiAssistantAccessDTO,
  AiConfirmActionInputDTO,
  AiCreateSessionInputDTO,
  AiInvokeMentionInputDTO,
  AiMessageDTO,
  AiProviderModelDTO,
  AiSendMessageInputDTO,
  AiSessionDTO,
  AiStreamEventDTO,
  AiTestConnectionInputDTO,
  AiTestConnectionResultDTO,
  AiTranscribeVoiceInputDTO,
  AiUpdateConfigInputDTO,
  AiUsageSummaryDTO,
  AiUserMemoryDTO,
  AiVoiceTranscriptionDTO,
} from '../dto/ai-assistant.dto';
import { AiAgentService, aiAssistantStreamTopic } from '../services/ai-agent.service';
import { AiConfigService } from '../services/ai-config.service';
import { AiQuotaService, type AiCallerUser } from '../services/ai-quota.service';
import { AiVoiceService } from '../services/ai-voice.service';

@Resolver()
export class AiAssistantResolver {
  constructor(
    private readonly configService: AiConfigService,
    private readonly quotaService: AiQuotaService,
    private readonly agentService: AiAgentService,
    private readonly voiceService: AiVoiceService,
    @Inject(REALTIME_CHANNEL_PORT) private readonly realtime: IRealtimeChannelPort
  ) {}

  private async assertCanUse(user: AiCallerUser): Promise<void> {
    const { enabled, config } = await this.configService.getResolved();
    if (!enabled) {
      throw DomainError.forbidden('AI_ASSISTANT_DISABLED');
    }
    const quota = this.quotaService.resolveEffectiveQuota(config, user);
    if (!quota.allowed) {
      throw DomainError.forbidden('AI_ASSISTANT_ACCESS_DENIED');
    }
  }

  @Query(() => AiAssistantAccessDTO, {
    name: 'aiAssistantAccess',
    description: 'Проверить доступ текущего пайщика к ИИ-помощнику @ai, голосу и остаткам рублёвых лимитов.',
  })
  @UseGuards(GqlJwtAuthGuard)
  async aiAssistantAccess(@CurrentUser() user: AiCallerUser): Promise<AiAssistantAccessDTO> {
    return this.quotaService.getAccessInfo(user);
  }

  @Query(() => [AiSessionDTO], {
    name: 'aiAssistantSessions',
    description: 'Список диалоговых сессий текущего пайщика в @ai.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantSessions(@CurrentUser() user: AiCallerUser): Promise<AiSessionDTO[]> {
    await this.assertCanUse(user);
    return this.agentService.listSessions(user.username);
  }

  @Query(() => [AiMessageDTO], {
    name: 'aiAssistantMessages',
    description: 'Сообщения выбранной сессии @ai.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantMessages(
    @CurrentUser() user: AiCallerUser,
    @Args('sessionId', { type: () => String }) sessionId: string
  ): Promise<AiMessageDTO[]> {
    await this.assertCanUse(user);
    return this.agentService.getMessages(user.username, sessionId);
  }

  @Mutation(() => AiSessionDTO, {
    name: 'aiAssistantCreateSession',
    description: 'Создать новую сессию диалога в @ai.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantCreateSession(
    @CurrentUser() user: AiCallerUser,
    @Args('input', { type: () => AiCreateSessionInputDTO, nullable: true })
    input?: AiCreateSessionInputDTO
  ): Promise<AiSessionDTO> {
    await this.assertCanUse(user);
    return this.agentService.createSession(user.username, input);
  }

  @Mutation(() => Boolean, {
    name: 'aiAssistantDeleteSession',
    description: 'Удалить сессию диалога @ai.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantDeleteSession(
    @CurrentUser() user: AiCallerUser,
    @Args('sessionId', { type: () => String }) sessionId: string
  ): Promise<boolean> {
    await this.assertCanUse(user);
    return this.agentService.deleteSession(user.username, sessionId);
  }

  @Query(() => [AiUserMemoryDTO], {
    name: 'aiAssistantUserMemories',
    description: 'Список сохранённых фактов долговременной памяти текущего пайщика.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantUserMemories(@CurrentUser() user: AiCallerUser): Promise<AiUserMemoryDTO[]> {
    await this.assertCanUse(user);
    return this.agentService.listUserMemories(user.username);
  }

  @Mutation(() => Boolean, {
    name: 'aiAssistantDeleteUserMemory',
    description: 'Удалить факт из долговременной памяти пайщика.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantDeleteUserMemory(
    @CurrentUser() user: AiCallerUser,
    @Args('memoryId', { type: () => String }) memoryId: string
  ): Promise<boolean> {
    await this.assertCanUse(user);
    return this.agentService.deleteUserMemory(user.username, memoryId);
  }

  @Mutation(() => AiMessageDTO, {
    name: 'aiAssistantSendMessage',
    description: 'Отправить сообщение агенту @ai с потоковой трансляцией ответа по WebSocket.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantSendMessage(
    @CurrentUser() user: AiCallerUser,
    @Context() ctx: { req?: { headers?: Record<string, string | undefined> } },
    @Args('input', { type: () => AiSendMessageInputDTO }) input: AiSendMessageInputDTO
  ): Promise<AiMessageDTO> {
    const authHeader = ctx?.req?.headers?.authorization ?? '';
    return this.agentService.sendMessage(user, authHeader, input);
  }

  @Mutation(() => AiMessageDTO, {
    name: 'aiAssistantConfirmAction',
    description: 'Подтвердить или отменить предложенную агентом GraphQL-мутацию.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantConfirmAction(
    @CurrentUser() user: AiCallerUser,
    @Context() ctx: { req?: { headers?: Record<string, string | undefined> } },
    @Args('input', { type: () => AiConfirmActionInputDTO }) input: AiConfirmActionInputDTO
  ): Promise<AiMessageDTO> {
    const authHeader = ctx?.req?.headers?.authorization ?? '';
    return this.agentService.confirmAction(user, authHeader, input);
  }

  @Mutation(() => AiVoiceTranscriptionDTO, {
    name: 'aiAssistantTranscribeVoice',
    description: 'Распознать голосовое сообщение через OpenAI-совместимый API (Whisper).',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantTranscribeVoice(
    @CurrentUser() user: AiCallerUser,
    @Args('input', { type: () => AiTranscribeVoiceInputDTO }) input: AiTranscribeVoiceInputDTO
  ): Promise<AiVoiceTranscriptionDTO> {
    return this.voiceService.transcribe(user, input);
  }

  @Mutation(() => AiMessageDTO, {
    name: 'aiAssistantInvokeMention',
    description: 'Вызвать @ai по @упоминанию из комментария к сущности (например, задачи Благороста) с JWT автора.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'use')
  async aiAssistantInvokeMention(
    @CurrentUser() user: AiCallerUser,
    @Context() ctx: { req?: { headers?: Record<string, string | undefined> } },
    @Args('input', { type: () => AiInvokeMentionInputDTO }) input: AiInvokeMentionInputDTO
  ): Promise<AiMessageDTO> {
    const authHeader = ctx?.req?.headers?.authorization ?? '';
    return this.agentService.invokeMention(user, authHeader, input);
  }

  @Subscription(() => AiStreamEventDTO, {
    name: 'aiAssistantEvents',
    description: 'Поток событий работы агента @ai в реальном времени (размышления, шаги, стриминг ответа).',
    resolve: (payload: { aiAssistantEvents: AiStreamEventDTO }) => payload.aiAssistantEvents,
  })
  async aiAssistantEvents(
    @CurrentUser() user: AiCallerUser
  ): Promise<AsyncIterator<{ aiAssistantEvents: AiStreamEventDTO }>> {
    if (!user?.username) {
      throw DomainError.forbidden('AI_ASSISTANT_WS_AUTH_REQUIRED');
    }
    const access = await this.quotaService.getAccessInfo(user);
    if (!access.canUse) {
      throw DomainError.forbidden('AI_ASSISTANT_ACCESS_DENIED');
    }
    return this.realtime.asyncIterator(aiAssistantStreamTopic(user.username));
  }

  // ==================== Администрирование (Председатель) ====================

  @Query(() => AiAdminConfigDTO, {
    name: 'aiAssistantAdminConfig',
    description: 'Получить настройки расширения «Персональный помощник v1» (API-ключ скрыт).',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'admin')
  async aiAssistantAdminConfig(): Promise<AiAdminConfigDTO> {
    return this.configService.getAdminConfig();
  }

  @Mutation(() => AiAdminConfigDTO, {
    name: 'aiAssistantUpdateConfig',
    description: 'Обновить настройки провайдера, квот в рублях и голосового ввода @ai.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'admin')
  async aiAssistantUpdateConfig(
    @Args('input', { type: () => AiUpdateConfigInputDTO }) input: AiUpdateConfigInputDTO
  ): Promise<AiAdminConfigDTO> {
    return this.configService.updateConfig(input.config);
  }

  @Query(() => [AiProviderModelDTO], {
    name: 'aiAssistantListModels',
    description: 'Получить актуальный список моделей и цен провайдера через /v1/models.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'admin')
  async aiAssistantListModels(
    @Args('input', { type: () => AiTestConnectionInputDTO, nullable: true })
    input?: AiTestConnectionInputDTO
  ): Promise<AiProviderModelDTO[]> {
    return this.configService.listModels(input);
  }

  @Mutation(() => AiTestConnectionResultDTO, {
    name: 'aiAssistantTestConnection',
    description: 'Проверить подключение к LLM-провайдеру тестовым запросом.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'admin')
  async aiAssistantTestConnection(
    @Args('input', { type: () => AiTestConnectionInputDTO, nullable: true })
    input?: AiTestConnectionInputDTO
  ): Promise<AiTestConnectionResultDTO> {
    return this.configService.testConnection(input);
  }

  @Query(() => AiUsageSummaryDTO, {
    name: 'aiAssistantAnalytics',
    description: 'Аналитика расходов @ai в рублях, токенах и секундах аудио по пайщикам и дням.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'admin')
  async aiAssistantAnalytics(
    @Args('filter', { type: () => AiAnalyticsFilterInputDTO, nullable: true })
    filter?: AiAnalyticsFilterInputDTO
  ): Promise<AiUsageSummaryDTO> {
    return this.quotaService.getAnalytics(filter);
  }

  @Query(() => [AiMessageDTO], {
    name: 'aiAssistantAdminUserMessages',
    description: 'Журнал сообщений пайщика с помощником за выбранный период (только председатель).',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('AiAssistant', 'admin')
  async aiAssistantAdminUserMessages(
    @Args('username', { type: () => String }) username: string,
    @Args('yearMonth', { type: () => String, nullable: true }) yearMonth?: string,
    @Args('dateFrom', { type: () => String, nullable: true }) dateFrom?: string,
    @Args('dateTo', { type: () => String, nullable: true }) dateTo?: string
  ): Promise<AiMessageDTO[]> {
    return this.agentService.getAdminUserMessages(username, yearMonth, dateFrom, dateTo);
  }
}
