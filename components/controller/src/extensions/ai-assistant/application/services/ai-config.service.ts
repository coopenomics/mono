import { Inject, Injectable } from '@nestjs/common';
import {
  DomainError,
  EXTENSION_REPOSITORY,
  type ExtensionDomainRepository,
} from '@coopenomics/extension-kit';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import {
  AI_ASSISTANT_EXTENSION_NAME,
  AiAssistantConfigSchema,
  defaultAiAssistantConfig,
  type IAiAssistantConfig,
} from '../../ai-assistant.config';
import type {
  AiAdminConfigDTO,
  AiTestConnectionInputDTO,
  AiTestConnectionResultDTO,
} from '../dto/ai-assistant.dto';

export interface IResolvedAiConfig {
  enabled: boolean;
  config: IAiAssistantConfig;
}

@Injectable()
export class AiConfigService {
  constructor(
    @Inject(EXTENSION_REPOSITORY)
    private readonly extensionRepository: ExtensionDomainRepository<IAiAssistantConfig>,
    @Inject(LOGGER_PORT)
    private readonly logger: ILoggerPort
  ) {
    this.logger.setContext(AiConfigService.name);
  }

  async getResolved(): Promise<IResolvedAiConfig> {
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    if (!ext || !ext.enabled) {
      return { enabled: false, config: defaultAiAssistantConfig };
    }
    const parsed = AiAssistantConfigSchema.safeParse(ext.config ?? {});
    return {
      enabled: true,
      config: parsed.success ? parsed.data : defaultAiAssistantConfig,
    };
  }

  async getAdminConfig(): Promise<AiAdminConfigDTO> {
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    const parsed = AiAssistantConfigSchema.safeParse(ext?.config ?? {});
    const cfg = parsed.success ? parsed.data : defaultAiAssistantConfig;
    const hasApiKey = Boolean(cfg.api_key && cfg.api_key.trim().length > 0);
    // Никогда не отдаём реальный API-ключ на фронтенд
    const safeConfig: Record<string, unknown> = {
      ...cfg,
      api_key: '',
    };
    return {
      enabled: Boolean(ext?.enabled),
      hasApiKey,
      config: safeConfig,
    };
  }

  async updateConfig(patch: Record<string, unknown>): Promise<AiAdminConfigDTO> {
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    if (!ext) {
      throw DomainError.notFound('AI_ASSISTANT_NOT_INSTALLED');
    }

    const current = AiAssistantConfigSchema.safeParse(ext.config ?? {});
    const baseCfg = current.success ? current.data : defaultAiAssistantConfig;

    // Если api_key не передан или пустой — сохраняем существующий ключ
    const incomingApiKey =
      typeof patch.api_key === 'string' && patch.api_key.trim().length > 0
        ? patch.api_key.trim()
        : baseCfg.api_key;

    const merged = AiAssistantConfigSchema.parse({
      ...baseCfg,
      ...patch,
      api_key: incomingApiKey,
    });

    ext.config = merged;
    await this.extensionRepository.update(ext);
    return this.getAdminConfig();
  }

  async testConnection(input?: AiTestConnectionInputDTO): Promise<AiTestConnectionResultDTO> {
    const { config } = await this.getResolved();
    const baseUrl = (input?.baseUrl?.trim() || config.base_url).replace(/\/+$/, '');
    const model = input?.model?.trim() || config.model;
    const apiKey = input?.apiKey?.trim() || config.api_key;

    const started = Date.now();
    if (!baseUrl || !model) {
      return {
        ok: false,
        model: model || null,
        latencyMs: 0,
        error: 'Не указан базовый URL или идентификатор модели.',
      };
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20_000);
      try {
        const response = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: 'Ответь одним словом: OK' }],
            max_tokens: 16,
            temperature: 0,
          }),
          signal: controller.signal,
        });

        const latencyMs = Date.now() - started;
        if (!response.ok) {
          const text = await response.text().catch(() => '');
          return {
            ok: false,
            model,
            latencyMs,
            error: `HTTP ${response.status}: ${text.slice(0, 300)}`,
          };
        }

        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          model?: string;
        };
        const reply = data.choices?.[0]?.message?.content?.trim() || 'OK';

        return {
          ok: true,
          model: data.model || model,
          latencyMs,
          reply,
          error: null,
        };
      } finally {
        clearTimeout(timeout);
      }
    } catch (err: unknown) {
      const latencyMs = Date.now() - started;
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`AI testConnection failed: ${msg}`);
      return {
        ok: false,
        model,
        latencyMs,
        error: msg,
      };
    }
  }
}
