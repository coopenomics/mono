// i18n-ignore-file: схема настроек расширения (метаданные полей формы для администратора)
import { z } from 'zod';
import {
  describeConfigField,
  ExtensionConfigSuppliedBy,
  type ExtensionConfigPolicy,
} from '@coopenomics/extension-kit';
import { isSafeExternalUrlSyntax } from './application/services/ai-url-safety';

export const AI_ASSISTANT_EXTENSION_NAME = 'ai-assistant';

export const DEFAULT_SBERCLOUD_BASE_URL = 'https://foundation-models.api.cloud.ru/v1';
export const DEFAULT_MODEL = 'GigaChat/GigaChat-4-708B-A41';
export const DEFAULT_VOICE_MODEL = 'openai/whisper-large-v3';

export const GroupQuotaSchema = z.object({
  enabled: z.boolean().default(false),
  monthly_group_limit_rub: z.number().min(0).default(0),
  daily_user_limit_rub: z.number().min(0).default(0),
});

export const UserQuotaOverrideSchema = z.object({
  username: z.string().min(1),
  enabled: z.boolean().default(true),
  daily_limit_rub: z.number().min(0).default(0),
  monthly_limit_rub: z.number().min(0).default(0),
});

export const AiAssistantConfigSchema = z.object({
  provider: z
    .enum(['sbercloud', 'openai_compatible'])
    .default('sbercloud')
    .describe(
      describeConfigField({
        label: 'Провайдер LLM',
        note: 'СберCloud / Cloud.ru (РФ, 152-ФЗ) или любой OpenAI-совместимый сервер.',
      })
    ),
  base_url: z
    .string()
    .default(DEFAULT_SBERCLOUD_BASE_URL)
    .refine((val) => isSafeExternalUrlSyntax(val.trim()), {
      message: 'Базовый URL API должен использовать HTTPS и указывать на внешний адрес.',
    })
    .describe(
      describeConfigField({
        label: 'Базовый URL API',
        note: 'OpenAI-совместимый эндпоинт (например, https://foundation-models.api.cloud.ru/v1).',
      })
    ),
  model: z
    .string()
    .default(DEFAULT_MODEL)
    .describe(
      describeConfigField({
        label: 'Текстовая модель',
        note: 'Идентификатор модели у выбранного провайдера.',
      })
    ),
  api_key: z
    .string()
    .default('')
    .describe(
      describeConfigField({
        label: 'API-ключ провайдера',
        note: 'Хранится зашифрованным и не передаётся в браузер.',
        password: true,
      })
    ),
  price_input_per_1m_rub: z
    .number()
    .min(0)
    .default(0)
    .describe(
      describeConfigField({
        label: 'Цена входа (₽ / 1 млн токенов)',
        note: 'Укажите 0 для бесплатного превью — денежные лимиты не будут блокировать работу.',
        append: '₽',
      })
    ),
  price_output_per_1m_rub: z
    .number()
    .min(0)
    .default(0)
    .describe(
      describeConfigField({
        label: 'Цена выхода (₽ / 1 млн токенов)',
        note: 'Укажите 0 для бесплатного превью.',
        append: '₽',
      })
    ),
  voice_enabled: z
    .boolean()
    .default(false)
    .describe(
      describeConfigField({
        label: 'Голосовой ввод в чате',
        note: 'Включает кнопку микрофона и распознавание речи через /v1/audio/transcriptions.',
      })
    ),
  voice_base_url: z
    .string()
    .default('')
    .refine((val) => !val.trim() || isSafeExternalUrlSyntax(val.trim()), {
      message: 'URL голосовой модели должен использовать HTTPS и указывать на внешний адрес.',
    })
    .describe(
      describeConfigField({
        label: 'URL для голосовой модели (опционально)',
        note: 'Оставьте пустым, чтобы использовать основной базовый URL и тот же API-ключ.',
      })
    ),
  voice_model: z
    .string()
    .default(DEFAULT_VOICE_MODEL)
    .describe(
      describeConfigField({
        label: 'Модель распознавания речи',
        note: 'Например, openai/whisper-large-v3.',
      })
    ),
  voice_price_per_sec_rub: z
    .number()
    .min(0)
    .default(0.01)
    .describe(
      describeConfigField({
        label: 'Цена голоса (₽ / сек)',
        note: 'Для Whisper v3 в Cloud.ru — 0.01 ₽/сек (0.60 ₽/мин).',
        append: '₽',
      })
    ),
  voice_max_duration_sec: z
    .number()
    .int()
    .min(5)
    .max(600)
    .default(120)
    .describe(
      describeConfigField({
        label: 'Макс. длительность голосового сообщения (сек)',
        note: 'Защита от случайной записи.',
        append: 'сек',
      })
    ),
  rate_limit_per_minute: z
    .number()
    .int()
    .min(1)
    .max(120)
    .default(20)
    .describe(
      describeConfigField({
        label: 'Лимит запросов в минуту на пайщика',
        note: 'Защита от спама и зацикливания.',
      })
    ),
  group_quotas: z
    .object({
      participants: GroupQuotaSchema.default({
        enabled: false,
        monthly_group_limit_rub: 0,
        daily_user_limit_rub: 0,
      }),
      council: GroupQuotaSchema.default({
        enabled: true,
        monthly_group_limit_rub: 5000,
        daily_user_limit_rub: 300,
      }),
      chairman: GroupQuotaSchema.default({
        enabled: true,
        monthly_group_limit_rub: 0,
        daily_user_limit_rub: 0,
      }),
    })
    .default({
      participants: { enabled: false, monthly_group_limit_rub: 0, daily_user_limit_rub: 0 },
      council: { enabled: true, monthly_group_limit_rub: 5000, daily_user_limit_rub: 300 },
      chairman: { enabled: true, monthly_group_limit_rub: 0, daily_user_limit_rub: 0 },
    })
    .describe(
      describeConfigField({
        label: 'Групповые квоты (₽)',
        note: '0 в поле лимита означает отсутствие денежного ограничения для включённой группы.',
      })
    ),
  user_overrides: z
    .array(UserQuotaOverrideSchema)
    .default([])
    .describe(
      describeConfigField({
        label: 'Персональные переопределения пайщиков',
        note: 'Точечный доступ и индивидуальные лимиты в рублях поверх правил группы.',
      })
    ),
});

export type IGroupQuota = z.infer<typeof GroupQuotaSchema>;
export type IUserQuotaOverride = z.infer<typeof UserQuotaOverrideSchema>;
export type IAiAssistantConfig = z.infer<typeof AiAssistantConfigSchema>;

export const defaultAiAssistantConfig: IAiAssistantConfig = AiAssistantConfigSchema.parse({});

export const aiAssistantConfigPolicy: ExtensionConfigPolicy = {
  api_key: { secret: true, suppliedBy: ExtensionConfigSuppliedBy.COOPERATIVE },
};
