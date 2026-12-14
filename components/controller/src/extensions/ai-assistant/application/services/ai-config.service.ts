import { Inject, Injectable } from '@nestjs/common';
import {
  DomainError,
  EXTENSION_REPOSITORY,
  EXTENSION_SECRET_SET,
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
  AiProviderModelDTO,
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

    // Игнорируем пустой ключ и маркер EXTENSION_SECRET_SET
    const rawKey = typeof patch.api_key === 'string' ? patch.api_key.trim() : '';
    const incomingApiKey =
      rawKey.length > 0 && rawKey !== EXTENSION_SECRET_SET ? rawKey : baseCfg.api_key;

    const validated = AiAssistantConfigSchema.safeParse({
      ...baseCfg,
      ...patch,
      api_key: incomingApiKey,
    });
    if (!validated.success) {
      throw DomainError.badRequest('AI_ASSISTANT_INVALID_CONFIG', {
        details: validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }

    // Для Cloud.ru автоматически синхронизируем актуальные цены выбранных моделей из /v1/models
    const finalConfig = { ...validated.data };
    if (finalConfig.provider === 'sbercloud') {
      const catalog = await this.listModels({
        baseUrl: finalConfig.base_url,
        apiKey: finalConfig.api_key,
      }).catch(() => []);
      const chatMeta = catalog.find((m) => m.id === finalConfig.model);
      if (chatMeta) {
        finalConfig.price_input_per_1m_rub = chatMeta.promptCostRub;
        finalConfig.price_output_per_1m_rub = chatMeta.generatedCostRub;
      }
      const audioMeta = catalog.find((m) => m.id === finalConfig.voice_model);
      if (audioMeta && audioMeta.generatedCostRub >= 0) {
        finalConfig.voice_price_per_sec_rub = audioMeta.generatedCostRub;
      }
    }

    await this.extensionRepository.update({
      name: AI_ASSISTANT_EXTENSION_NAME,
      config: finalConfig,
    });
    return this.getAdminConfig();
  }

  async listModels(input?: AiTestConnectionInputDTO): Promise<AiProviderModelDTO[]> {
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    const parsed = AiAssistantConfigSchema.safeParse(ext?.config ?? {});
    const config = parsed.success ? parsed.data : defaultAiAssistantConfig;

    const savedBaseUrl = config.base_url.replace(/\/+$/, '');
    const requestedBaseUrl = input?.baseUrl?.trim().replace(/\/+$/, '');
    const baseUrl = requestedBaseUrl || savedBaseUrl;
    if (!baseUrl) return [];

    const incomingKey = input?.apiKey?.trim();
    const apiKey =
      incomingKey && incomingKey !== EXTENSION_SECRET_SET
        ? incomingKey
        : !requestedBaseUrl || requestedBaseUrl === savedBaseUrl
          ? config.api_key
          : '';

    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (!response.ok) {
        this.logger.warn(`AI listModels failed HTTP ${response.status}`);
        return [];
      }

      const json = (await response.json()) as {
        data?: Array<{
          id?: string;
          context_length?: number;
          max_model_len?: number;
          function_calling?: boolean;
          metadata?: {
            name?: string;
            type?: string;
            provider?: string;
            prompt_tokens_cost?: number;
            generated_tokens_cost?: number;
          };
        }>;
      };

      const rawList = Array.isArray(json.data) ? json.data : [];
      const models: AiProviderModelDTO[] = [];

      for (const m of rawList) {
        const id = m.id?.trim();
        if (!id) continue;
        const meta = m.metadata ?? {};
        const rawType = (meta.type ?? '').toLowerCase();
        const idLower = id.toLowerCase();

        let category: 'chat' | 'audio' | 'other' = 'other';
        if (rawType === 'audio-to-text' || idLower.includes('whisper') || idLower.includes('asr')) {
          category = 'audio';
        } else if (
          rawType === 'llm' ||
          (!rawType &&
            !idLower.includes('embed') &&
            !idLower.includes('rerank') &&
            !idLower.includes('tts') &&
            !idLower.includes('guard'))
        ) {
          category = 'chat';
        }

        const promptCostRub =
          typeof meta.prompt_tokens_cost === 'number' && meta.prompt_tokens_cost >= 0
            ? meta.prompt_tokens_cost
            : 0;
        const generatedCostRub =
          typeof meta.generated_tokens_cost === 'number' && meta.generated_tokens_cost >= 0
            ? meta.generated_tokens_cost
            : 0;

        models.push({
          id,
          name: meta.name?.trim() || id,
          category,
          provider: meta.provider?.trim() || 'unknown',
          contextLength: Number(m.context_length ?? m.max_model_len ?? 0),
          functionCalling: Boolean(m.function_calling),
          promptCostRub,
          generatedCostRub,
          isFree: promptCostRub === 0 && generatedCostRub === 0,
        });
      }

      // Сначала локальные cloud.ru и бесплатные, далее по цене входа
      models.sort((a, b) => {
        const aLocal = a.provider === 'cloud.ru' ? 0 : 1;
        const bLocal = b.provider === 'cloud.ru' ? 0 : 1;
        if (aLocal !== bLocal) return aLocal - bLocal;
        if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
        return a.promptCostRub - b.promptCostRub || a.name.localeCompare(b.name);
      });

      return models;
    } catch (err: unknown) {
      this.logger.warn(`AI listModels error: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    } finally {
      clearTimeout(timeout);
    }
  }

  async testConnection(input?: AiTestConnectionInputDTO): Promise<AiTestConnectionResultDTO> {
    // Читаем конфиг напрямую, чтобы проверка работала и до включения расширения
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    const parsed = AiAssistantConfigSchema.safeParse(ext?.config ?? {});
    const config = parsed.success ? parsed.data : defaultAiAssistantConfig;

    const savedBaseUrl = config.base_url.replace(/\/+$/, '');
    const requestedBaseUrl = input?.baseUrl?.trim().replace(/\/+$/, '');
    const baseUrl = requestedBaseUrl || savedBaseUrl;
    const model = input?.model?.trim() || config.model;

    // Не отправляем сохранённый api_key на сторонний URL, отличный от сохранённого
    const incomingKey = input?.apiKey?.trim();
    const apiKey =
      incomingKey && incomingKey !== EXTENSION_SECRET_SET
        ? incomingKey
        : !requestedBaseUrl || requestedBaseUrl === savedBaseUrl
          ? config.api_key
          : '';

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
