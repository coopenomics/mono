import './i18n';
import { type DynamicModule, Inject, Injectable, Module } from '@nestjs/common';
import {
  APP_RIGHTS,
  BaseExtensionModule,
  EXTENSION_REPOSITORY,
  RightsGuard,
  type ExtensionDomainEntity,
  type ExtensionDomainRepository,
} from '@coopenomics/extension-kit';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import {
  AI_ASSISTANT_EXTENSION_NAME,
  AiAssistantConfigSchema,
  defaultAiAssistantConfig,
  type IAiAssistantConfig,
} from './ai-assistant.config';
import { AI_PLAYBOOKS_TOKEN, type IAiPlaybook } from './ai-assistant.ports';
import { AiAssistantRights } from './application/access/ai-assistant-rights';
import { AiAssistantResolver } from './application/resolvers/ai-assistant.resolver';
import { AiAgentService } from './application/services/ai-agent.service';
import { AiConfigService } from './application/services/ai-config.service';
import { AiDocsService } from './application/services/ai-docs.service';
import { AiOutputFormatterService } from './application/services/ai-output-formatter.service';
import { AiQuotaService } from './application/services/ai-quota.service';
import { AiSchemaIndexService } from './application/services/ai-schema-index.service';
import { AiVoiceService } from './application/services/ai-voice.service';

@Injectable()
export class AiAssistantExtension extends BaseExtensionModule {
  name = AI_ASSISTANT_EXTENSION_NAME;
  extension!: ExtensionDomainEntity<IAiAssistantConfig>;
  public configSchemas = AiAssistantConfigSchema;
  public defaultConfig = defaultAiAssistantConfig;

  constructor(
    @Inject(EXTENSION_REPOSITORY)
    private readonly extensionRepository: ExtensionDomainRepository<IAiAssistantConfig>,
    @Inject(LOGGER_PORT)
    private readonly logger: ILoggerPort,
    private readonly configService: AiConfigService
  ) {
    super();
    this.logger.setContext(AiAssistantExtension.name);
  }

  async initialize(): Promise<void> {
    await this.configService.ensureApiKeyEncrypted();
    const ext = await this.extensionRepository.findByName(this.name);
    if (ext) {
      this.extension = ext;
    }
    this.logger.log('AiAssistantExtension initialized');
  }
}

@Module({
  providers: [
    AiAssistantExtension,
    AiAssistantRights,
    { provide: APP_RIGHTS, useExisting: AiAssistantRights },
    RightsGuard,
    AiConfigService,
    AiDocsService,
    AiOutputFormatterService,
    AiSchemaIndexService,
    AiQuotaService,
    AiAgentService,
    { provide: 'AI_ASSISTANT_MENTION_RUNNER', useExisting: AiAgentService },
    AiVoiceService,
    AiAssistantResolver,
    { provide: AI_PLAYBOOKS_TOKEN, useValue: [] },
  ],
  exports: [
    AiAssistantExtension,
    AiConfigService,
    AiDocsService,
    AiOutputFormatterService,
    AiSchemaIndexService,
    AiQuotaService,
    AiAgentService,
    'AI_ASSISTANT_MENTION_RUNNER',
    AiVoiceService,
  ],
})
export class AiAssistantExtensionModule {
  constructor(private readonly aiAssistantExtension: AiAssistantExtension) {}

  static forRoot(playbooks: readonly IAiPlaybook[]): DynamicModule {
    return {
      module: AiAssistantExtensionModule,
      providers: [{ provide: AI_PLAYBOOKS_TOKEN, useValue: playbooks }],
    };
  }

  async initialize(): Promise<void> {
    await this.aiAssistantExtension.initialize();
  }
}
