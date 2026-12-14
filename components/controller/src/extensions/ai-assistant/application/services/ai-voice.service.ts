import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import type { IAiAssistantConfig } from '../../ai-assistant.config';
import type { AiTranscribeVoiceInputDTO, AiVoiceTranscriptionDTO } from '../dto/ai-assistant.dto';
import { AiConfigService } from './ai-config.service';
import { AiQuotaService, type AiCallerUser } from './ai-quota.service';
import { assertSafeExternalUrl, readResponseTextWithLimit } from './ai-url-safety';

const ALLOWED_VOICE_MIME_EXT: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-m4a': 'm4a',
  'audio/flac': 'flac',
};

const MAX_VOICE_BYTES = 25 * 1024 * 1024;
const MAX_VOICE_BASE64_LEN = Math.ceil((MAX_VOICE_BYTES * 4) / 3) + 16;

@Injectable()
export class AiVoiceService {
  constructor(
    private readonly configService: AiConfigService,
    private readonly quotaService: AiQuotaService,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort
  ) {
    this.logger.setContext(AiVoiceService.name);
  }

  async transcribe(
    user: AiCallerUser,
    input: AiTranscribeVoiceInputDTO
  ): Promise<AiVoiceTranscriptionDTO> {
    const { enabled, config: resolvedConfig } = await this.configService.getResolved();
    if (!enabled) {
      throw DomainError.forbidden('AI_ASSISTANT_DISABLED');
    }
    const { mimeType, ext, buffer } = this.validateVoiceInput(resolvedConfig, input);
    const { config, roleGroup } = await this.quotaService.assertCanExecute(user, 'voice');

    const baseUrl = (config.voice_base_url?.trim() || config.base_url).replace(/\/+$/, '');
    await assertSafeExternalUrl(baseUrl);

    const model = config.voice_model.trim();
    const rawBody = await this.callWhisperApi({ baseUrl, apiKey: config.api_key, model, mimeType, ext, buffer });
    const { text, duration } = this.parseWhisperResponse(rawBody, input.durationSeconds, buffer.length);
    const costRub = this.quotaService.calculateVoiceCostRub(config, duration);

    await this.quotaService.recordUsage({
      username: user.username,
      roleGroup,
      model,
      audioSeconds: duration,
      costRub,
    });

    if (duration > config.voice_max_duration_sec) {
      throw DomainError.badRequest('AI_ASSISTANT_VOICE_TOO_LONG');
    }

    return {
      text,
      audioSeconds: Number(duration.toFixed(2)),
      costRub,
    };
  }

  private validateVoiceInput(
    config: IAiAssistantConfig,
    input: AiTranscribeVoiceInputDTO
  ): { mimeType: string; ext: string; buffer: Buffer } {
    if (!config.voice_enabled) {
      throw DomainError.forbidden('AI_ASSISTANT_VOICE_DISABLED');
    }

    const declaredDuration = Math.max(0.5, Number(input.durationSeconds || 0));
    if (declaredDuration > config.voice_max_duration_sec) {
      throw DomainError.badRequest('AI_ASSISTANT_VOICE_TOO_LONG');
    }

    const normalizedMime = (input.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
    const ext = ALLOWED_VOICE_MIME_EXT[normalizedMime];
    if (!ext) {
      throw DomainError.badRequest('AI_ASSISTANT_VOICE_UNSUPPORTED_MIME');
    }

    if (input.audioBase64.length > MAX_VOICE_BASE64_LEN) {
      throw DomainError.badRequest('AI_ASSISTANT_VOICE_INVALID_SIZE');
    }

    const buffer = Buffer.from(input.audioBase64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_VOICE_BYTES) {
      throw DomainError.badRequest('AI_ASSISTANT_VOICE_INVALID_SIZE');
    }

    return { mimeType: normalizedMime, ext, buffer };
  }

  private async callWhisperApi(params: {
    baseUrl: string;
    apiKey: string;
    model: string;
    mimeType: string;
    ext: string;
    buffer: Buffer;
  }): Promise<string> {
    const formData = new FormData();
    formData.append('file', new Blob([params.buffer], { type: params.mimeType }), `voice.${params.ext}`);
    formData.append('model', params.model);
    formData.append('response_format', 'verbose_json');
    formData.append('temperature', '0.2');
    formData.append('language', 'ru');

    const headers: Record<string, string> = {};
    if (params.apiKey) {
      headers.Authorization = `Bearer ${params.apiKey}`;
    }

    const controller = new AbortController();
    // timing: timeout — предел ожидания распознавания речи Whisper
    const timeout = setTimeout(() => controller.abort(), 45_000);
    try {
      await assertSafeExternalUrl(params.baseUrl);
      const response = await fetch(`${params.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers,
        body: formData,
        signal: controller.signal,
        redirect: 'error',
      });

      if (!response.ok) {
        const errText = await readResponseTextWithLimit(response, 8_192).catch(() => '');
        await response.body?.cancel().catch(() => undefined);
        this.logger.warn(`Whisper transcription failed HTTP ${response.status}: ${errText.slice(0, 300)}`);
        throw DomainError.internal('AI_ASSISTANT_VOICE_ERROR', { status: response.status });
      }

      return await readResponseTextWithLimit(response);
    } finally {
      clearTimeout(timeout);
    }
  }

  private parseWhisperResponse(
    rawBody: string,
    declaredDurationSeconds: number,
    bufferLength: number
  ): { text: string; duration: number } {
    const estimatedDuration = Math.max(1, Math.ceil(bufferLength / 16_000));
    const fallbackDuration = Math.max(1, Number(declaredDurationSeconds || 1), estimatedDuration);
    const trimmed = rawBody.trim();
    if (!trimmed.startsWith('{')) {
      return { text: trimmed, duration: fallbackDuration };
    }

    try {
      const parsed = JSON.parse(trimmed) as { text?: unknown; duration?: unknown };
      const text = typeof parsed.text === 'string' ? parsed.text.trim() : trimmed;
      const rawDuration = Number(parsed.duration);
      const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : fallbackDuration;
      return { text, duration };
    } catch {
      return { text: trimmed, duration: fallbackDuration };
    }
  }
}
