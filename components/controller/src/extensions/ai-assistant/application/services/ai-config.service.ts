// i18n-ignore-file: системные метаданные и диагностика LLM-провайдера
import { Inject, Injectable } from '@nestjs/common';
import {
  DomainError,
  EXTENSION_REPOSITORY,
  EXTENSION_SECRET_SET,
  type ExtensionDomainRepository,
} from '@coopenomics/extension-kit';
import {
  LOGGER_PORT,
  SECRET_CIPHER_PORT,
  type ILoggerPort,
  type ISecretCipherPort,
} from '@coopenomics/innercoop';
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
import { assertSafeExternalUrl, readResponseTextWithLimit } from './ai-url-safety';

export interface IResolvedAiConfig {
  enabled: boolean;
  config: IAiAssistantConfig;
}

interface RawModelEntry {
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
}

@Injectable()
export class AiConfigService {
  constructor(
    @Inject(EXTENSION_REPOSITORY)
    private readonly extensionRepository: ExtensionDomainRepository<IAiAssistantConfig>,
    @Inject(LOGGER_PORT)
    private readonly logger: ILoggerPort,
    @Inject(SECRET_CIPHER_PORT)
    private readonly cipher: ISecretCipherPort
  ) {
    this.logger.setContext(AiConfigService.name);
  }

  private normalizeUrl(url?: string): string {
    return (url ?? '').trim().replace(/\/+$/, '');
  }

  private unwrapBoundSecret(raw: string, baseUrl: string, voiceBaseUrl: string): string {
    if (!raw.startsWith('{"k":')) return raw;
    try {
      const parsed = JSON.parse(raw) as { k?: string; b?: string; v?: string };
      if (parsed.b !== this.normalizeUrl(baseUrl) || parsed.v !== this.normalizeUrl(voiceBaseUrl)) {
        this.logger.warn('AI api_key ignored because base_url or voice_base_url changed');
        return '';
      }
      return typeof parsed.k === 'string' ? parsed.k : '';
    } catch {
      return '';
    }
  }

  private decryptApiKey(stored: string, baseUrl: string, voiceBaseUrl: string): string {
    const trimmed = stored.trim();
    if (!trimmed) return '';
    if (!trimmed.startsWith('enc:')) return trimmed;
    try {
      const raw = this.cipher.decrypt(trimmed.slice(4));
      return this.unwrapBoundSecret(raw, baseUrl, voiceBaseUrl);
    } catch (err: unknown) {
      this.logger.warn(`Failed to decrypt AI api_key: ${err instanceof Error ? err.message : String(err)}`);
      return '';
    }
  }

  private encryptApiKey(plain: string, baseUrl: string, voiceBaseUrl: string): string {
    const trimmed = plain.trim();
    if (!trimmed) return '';
    const payload = JSON.stringify({
      k: trimmed,
      b: this.normalizeUrl(baseUrl),
      v: this.normalizeUrl(voiceBaseUrl),
    });
    return `enc:${this.cipher.encrypt(payload)}`;
  }

  private async ensureStoredKeyEncrypted(cfg: IAiAssistantConfig): Promise<IAiAssistantConfig> {
    const trimmed = cfg.api_key.trim();
    if (!trimmed || trimmed.startsWith('enc:')) return cfg;
    const encryptedConfig: IAiAssistantConfig = {
      ...cfg,
      api_key: this.encryptApiKey(trimmed, cfg.base_url, cfg.voice_base_url),
    };
    await this.extensionRepository.update({
      name: AI_ASSISTANT_EXTENSION_NAME,
      config: encryptedConfig,
    });
    return encryptedConfig;
  }

  async ensureApiKeyEncrypted(): Promise<void> {
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    if (!ext) return;
    const cfg = this.parseStoredConfig(ext.config);
    await this.ensureStoredKeyEncrypted(cfg);
  }

  private parseStoredConfig(raw: unknown): IAiAssistantConfig {
    const parsed = AiAssistantConfigSchema.safeParse(raw ?? {});
    return parsed.success ? parsed.data : defaultAiAssistantConfig;
  }

  async getResolved(): Promise<IResolvedAiConfig> {
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    if (!ext || !ext.enabled) {
      return { enabled: false, config: defaultAiAssistantConfig };
    }
    const cfg = await this.ensureStoredKeyEncrypted(this.parseStoredConfig(ext.config));
    return {
      enabled: true,
      config: {
        ...cfg,
        api_key: this.decryptApiKey(cfg.api_key, cfg.base_url, cfg.voice_base_url),
      },
    };
  }

  async getAdminConfig(): Promise<AiAdminConfigDTO> {
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    const parsed = this.parseStoredConfig(ext?.config);
    const cfg = ext ? await this.ensureStoredKeyEncrypted(parsed) : parsed;
    const hasApiKey = Boolean(cfg.api_key && cfg.api_key.trim().length > 0);
    // Никогда не отдаём реальный API-ключ на фронтенд
    return {
      enabled: Boolean(ext?.enabled),
      hasApiKey,
      config: { ...cfg, api_key: '' },
    };
  }

  private resolveIncomingApiKey(baseCfg: IAiAssistantConfig, patch: Record<string, unknown>): string {
    const rawKey = typeof patch.api_key === 'string' ? patch.api_key.trim() : '';
    if (rawKey.length > 0 && rawKey !== EXTENSION_SECRET_SET) {
      return rawKey;
    }
    const nextBaseUrl = typeof patch.base_url === 'string' ? patch.base_url : baseCfg.base_url;
    const nextVoiceUrl = typeof patch.voice_base_url === 'string' ? patch.voice_base_url : baseCfg.voice_base_url;
    const baseUrlChanged = this.normalizeUrl(nextBaseUrl) !== this.normalizeUrl(baseCfg.base_url);
    const voiceUrlChanged = this.normalizeUrl(nextVoiceUrl) !== this.normalizeUrl(baseCfg.voice_base_url);
    // При смене URL без передачи нового ключа сбрасываем старый секрет
    if (baseUrlChanged || voiceUrlChanged) {
      return '';
    }
    return this.decryptApiKey(baseCfg.api_key, baseCfg.base_url, baseCfg.voice_base_url);
  }

  private async syncSbercloudPricing(config: IAiAssistantConfig, plainApiKey: string): Promise<void> {
    if (config.provider !== 'sbercloud') return;
    const catalog = await this.listModels({
      baseUrl: config.base_url,
      apiKey: plainApiKey,
    }).catch(() => []);
    const chatMeta = catalog.find((m) => m.id === config.model);
    if (chatMeta) {
      config.price_input_per_1m_rub = chatMeta.promptCostRub;
      config.price_output_per_1m_rub = chatMeta.generatedCostRub;
    }
    const audioMeta = catalog.find((m) => m.id === config.voice_model);
    if (audioMeta && audioMeta.generatedCostRub > 0) {
      config.voice_price_per_sec_rub = audioMeta.generatedCostRub;
    }
  }

  async updateConfig(patch: Record<string, unknown>): Promise<AiAdminConfigDTO> {
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    if (!ext) {
      throw DomainError.notFound('AI_ASSISTANT_NOT_INSTALLED');
    }

    const baseCfg = this.parseStoredConfig(ext.config);
    const plainApiKey = this.resolveIncomingApiKey(baseCfg, patch);

    const validated = AiAssistantConfigSchema.safeParse({
      ...baseCfg,
      ...patch,
      api_key: plainApiKey,
    });
    if (!validated.success) {
      throw DomainError.badRequest('AI_ASSISTANT_INVALID_CONFIG', {
        details: validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }

    const finalConfig = { ...validated.data };
    await assertSafeExternalUrl(finalConfig.base_url.trim());
    if (finalConfig.voice_base_url?.trim()) {
      await assertSafeExternalUrl(finalConfig.voice_base_url.trim());
    }

    await this.syncSbercloudPricing(finalConfig, plainApiKey);
    finalConfig.api_key = this.encryptApiKey(plainApiKey, finalConfig.base_url, finalConfig.voice_base_url);

    await this.extensionRepository.update({
      name: AI_ASSISTANT_EXTENSION_NAME,
      config: finalConfig,
    });
    return this.getAdminConfig();
  }

  private async resolveConnectionTarget(input?: AiTestConnectionInputDTO): Promise<{
    baseUrl: string;
    model: string;
    apiKey: string;
  }> {
    const ext = await this.extensionRepository.findByName(AI_ASSISTANT_EXTENSION_NAME);
    const parsed = this.parseStoredConfig(ext?.config);
    const config = ext ? await this.ensureStoredKeyEncrypted(parsed) : parsed;
    const savedBaseUrl = this.normalizeUrl(config.base_url);
    const requestedBaseUrl = this.normalizeUrl(input?.baseUrl);
    const baseUrl = requestedBaseUrl || savedBaseUrl;
    const model = input?.model?.trim() || config.model;

    const incomingKey = input?.apiKey?.trim();
    const useSavedKey = !requestedBaseUrl || requestedBaseUrl === savedBaseUrl;
    const apiKey =
      incomingKey && incomingKey !== EXTENSION_SECRET_SET
        ? incomingKey
        : useSavedKey
          ? this.decryptApiKey(config.api_key, config.base_url, config.voice_base_url)
          : '';

    return { baseUrl, model, apiKey };
  }

  private parseNonNegativeCost(value: unknown): number {
    return typeof value === 'number' && value >= 0 ? value : 0;
  }

  private mapModelEntry(m: RawModelEntry): AiProviderModelDTO | null {
    const id = m.id?.trim();
    if (!id) return null;
    const meta = m.metadata ?? {};
    const category = this.resolveModelCategory((meta.type ?? '').toLowerCase(), id.toLowerCase());
    const promptCostRub = this.parseNonNegativeCost(meta.prompt_tokens_cost);
    const generatedCostRub = this.parseNonNegativeCost(meta.generated_tokens_cost);

    return {
      id,
      name: meta.name?.trim() || id,
      category,
      provider: meta.provider?.trim() || 'unknown',
      contextLength: Number(m.context_length ?? m.max_model_len ?? 0),
      functionCalling: Boolean(m.function_calling),
      promptCostRub,
      generatedCostRub,
      isFree: promptCostRub === 0 && generatedCostRub === 0,
    };
  }

  private resolveModelCategory(rawType: string, idLower: string): 'chat' | 'audio' | 'other' {
    if (rawType === 'audio-to-text' || idLower.includes('whisper') || idLower.includes('asr')) {
      return 'audio';
    }
    const isExcluded = ['embed', 'rerank', 'tts', 'guard'].some((kw) => idLower.includes(kw));
    if (rawType === 'llm' || (!rawType && !isExcluded)) {
      return 'chat';
    }
    return 'other';
  }

  private sortModels(models: AiProviderModelDTO[]): AiProviderModelDTO[] {
    return models.sort((a, b) => {
      const aLocal = a.provider === 'cloud.ru' ? 0 : 1;
      const bLocal = b.provider === 'cloud.ru' ? 0 : 1;
      if (aLocal !== bLocal) return aLocal - bLocal;
      if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
      return a.promptCostRub - b.promptCostRub || a.name.localeCompare(b.name);
    });
  }

  async listModels(input?: AiTestConnectionInputDTO): Promise<AiProviderModelDTO[]> {
    const { baseUrl, apiKey } = await this.resolveConnectionTarget(input);
    if (!baseUrl) return [];

    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const controller = new AbortController();
    // timing: timeout — предел ожидания списка моделей LLM-провайдера
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      await assertSafeExternalUrl(baseUrl);
      const response = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: controller.signal,
        redirect: 'error',
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        this.logger.warn(`AI listModels failed HTTP ${response.status}`);
        return [];
      }
      const rawText = await readResponseTextWithLimit(response);
      const json = JSON.parse(rawText) as { data?: RawModelEntry[] };
      const rawList = Array.isArray(json.data) ? json.data : [];
      const models = rawList.map((m) => this.mapModelEntry(m)).filter((m): m is AiProviderModelDTO => m !== null);
      return this.sortModels(models);
    } catch (err: unknown) {
      this.logger.warn(`AI listModels error: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    } finally {
      clearTimeout(timeout);
    }
  }

  async testConnection(input?: AiTestConnectionInputDTO): Promise<AiTestConnectionResultDTO> {
    const { baseUrl, model, apiKey } = await this.resolveConnectionTarget(input);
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
      await assertSafeExternalUrl(baseUrl);
      return await this.sendTestCompletion(baseUrl, model, apiKey, started);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`AI testConnection failed: ${msg}`);
      return { ok: false, model, latencyMs: Date.now() - started, error: msg };
    }
  }

  private async sendTestCompletion(
    baseUrl: string,
    model: string,
    apiKey: string,
    started: number
  ): Promise<AiTestConnectionResultDTO> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const controller = new AbortController();
    // timing: timeout — предел ожидания тестового запроса к LLM-провайдеру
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
        redirect: 'error',
      });
      const latencyMs = Date.now() - started;
      if (!response.ok) {
        const text = await readResponseTextWithLimit(response, 8_192).catch(() => '');
        return { ok: false, model, latencyMs, error: `HTTP ${response.status}: ${text.slice(0, 300)}` };
      }
      const rawText = await readResponseTextWithLimit(response);
      const data = JSON.parse(rawText) as {
        choices?: Array<{ message?: { content?: string } }>;
        model?: string;
      };
      const reply = data.choices?.[0]?.message?.content?.trim() || 'OK';
      return { ok: true, model: data.model || model, latencyMs, reply, error: null };
    } finally {
      clearTimeout(timeout);
    }
  }
}
