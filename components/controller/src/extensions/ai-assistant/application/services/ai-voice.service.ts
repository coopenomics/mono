import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import type { AiTranscribeVoiceInputDTO, AiVoiceTranscriptionDTO } from '../dto/ai-assistant.dto';
import { AiQuotaService, type AiCallerUser } from './ai-quota.service';

@Injectable()
export class AiVoiceService {
  constructor(
    private readonly quotaService: AiQuotaService,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort
  ) {
    this.logger.setContext(AiVoiceService.name);
  }

  async transcribe(
    user: AiCallerUser,
    input: AiTranscribeVoiceInputDTO
  ): Promise<AiVoiceTranscriptionDTO> {
    const { config, roleGroup } = await this.quotaService.assertCanExecute(user, 'voice');

    if (!config.voice_enabled) {
      throw DomainError.forbidden('AI_ASSISTANT_VOICE_DISABLED');
    }

    const duration = Math.max(0.5, Number(input.durationSeconds || 0));
    if (duration > config.voice_max_duration_sec) {
      throw DomainError.badRequest('AI_ASSISTANT_VOICE_TOO_LONG');
    }

    const baseUrl = (config.voice_base_url?.trim() || config.base_url).replace(/\/+$/, '');
    const model = config.voice_model.trim();
    const mimeType = input.mimeType || 'audio/webm';
    const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm';

    const buffer = Buffer.from(input.audioBase64, 'base64');
    if (buffer.length === 0 || buffer.length > 25 * 1024 * 1024) {
      throw DomainError.badRequest('AI_ASSISTANT_VOICE_INVALID_SIZE');
    }

    const formData = new FormData();
    formData.append('file', new Blob([buffer], { type: mimeType }), `voice.${ext}`);
    formData.append('model', model);
    formData.append('response_format', 'text');
    formData.append('temperature', '0.2');
    formData.append('language', 'ru');

    const headers: Record<string, string> = {};
    if (config.api_key) {
      headers.Authorization = `Bearer ${config.api_key}`;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45_000);
    try {
      const response = await fetch(`${baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers,
        body: formData,
        signal: controller.signal,
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        this.logger.warn(`Whisper transcription failed HTTP ${response.status}: ${errText.slice(0, 300)}`);
        throw DomainError.internal('AI_ASSISTANT_VOICE_ERROR', { status: response.status });
      }

      const rawBody = await response.text();
      let text = rawBody.trim();
      if (text.startsWith('{')) {
        try {
          const parsed = JSON.parse(text) as { text?: string };
          if (typeof parsed.text === 'string') text = parsed.text.trim();
        } catch {
          // оставляем как plain text
        }
      }
      const costRub = this.quotaService.calculateVoiceCostRub(config, duration);

      await this.quotaService.recordUsage({
        username: user.username,
        roleGroup,
        model,
        audioSeconds: duration,
        costRub,
      });

      return {
        text,
        audioSeconds: Number(duration.toFixed(2)),
        costRub,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
