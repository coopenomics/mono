import { Inject, Injectable, Module } from '@nestjs/common';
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
import { AiAssistantRights } from './application/access/ai-assistant-rights';
import { AiAssistantResolver } from './application/resolvers/ai-assistant.resolver';
import { AiAgentService } from './application/services/ai-agent.service';
import { AiConfigService } from './application/services/ai-config.service';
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
    private readonly logger: ILoggerPort
  ) {
    super();
    this.logger.setContext(AiAssistantExtension.name);
  }

  async initialize(): Promise<void> {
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
    AiSchemaIndexService,
    AiQuotaService,
    AiAgentService,
    AiVoiceService,
    AiAssistantResolver,
  ],
  exports: [
    AiAssistantExtension,
    AiConfigService,
    AiSchemaIndexService,
    AiQuotaService,
    AiAgentService,
    AiVoiceService,
  ],
})
export class AiAssistantExtensionModule {}
