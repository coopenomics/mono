<template lang="pug">
.ai-page
  .ai-page__content
    BaseBanner.q-mb-md(variant='info')
      | Приложение бесплатное и работает по вашему API-ключу. Для работы в контуре РФ используйте СберCloud / Cloud.ru.

    //- Секция 1: Провайдер и API-ключ
    BaseCard.ai-section
      .ai-section__head
        .ai-section__title Провайдер и ключ доступа
        .ai-section__sub Выберите сервис моделей и укажите ваш API-ключ

      .ai-row
        .ai-row__label
          .ai-row__name Провайдер
          .ai-row__hint Cloud.ru работает в контуре РФ и подтягивает каталог моделей с ценами автоматически
        .ai-row__control
          BaseSelect(
            v-model='form.provider',
            :options='providerOptions',
            option-label='label',
            option-value='value',
            emit-value,
            map-options,
            @update:model-value='onProviderChange'
          )

      .ai-row(v-if='!isSberCloud')
        .ai-row__label
          .ai-row__name Базовый URL API
          .ai-row__hint Адрес OpenAI-совместимого сервера (например, vLLM, Ollama или OpenRouter)
        .ai-row__control
          BaseInput(v-model='form.base_url', placeholder='https://api.example.com/v1')

      .ai-row
        .ai-row__label
          .row.items-center.q-gutter-xs
            span.ai-row__name API-ключ
            BaseBadge(:variant='hasApiKey ? "pos" : "neutral"') {{ hasApiKey ? 'Задан' : 'Не задан' }}
          .ai-row__hint Ключ хранится зашифрованным на сервере и не передаётся в браузер
        .ai-row__control
          BaseInput(
            v-model='form.api_key',
            type='password',
            :placeholder='hasApiKey ? "Введите новый ключ для замены" : "Вставьте API-ключ"'
          )

    //- Секция 2: Текстовая модель
    BaseCard.ai-section
      .ai-section__head-row
        .ai-section__head
          .ai-section__title Текстовая модель
          .ai-section__sub Основная модель для ответов и работы с данными кооператива
        BaseButton(
          v-if='isSberCloud',
          variant='secondary',
          size='sm',
          :loading='loadingModels',
          @click='loadModels'
        )
          q-icon(name='refresh', size='15px')
          span.q-ml-xs Обновить каталог

      .ai-filters(v-if='isSberCloud')
        q-toggle(v-model='onlyRuModels', dense, label='Только РФ')
        q-toggle(v-model='onlyToolsModels', dense, label='Только с вызовом инструментов')

      .ai-row
        .ai-row__label
          .ai-row__name Модель чата
          .ai-row__hint(v-if='isSberCloud && selectedChatModel')
            | Контекст: {{ formatCtx(selectedChatModel.contextLength) || '—' }} ·
            | {{ selectedChatModel.isFree ? 'Бесплатно' : `${selectedChatModel.promptCostRub} ₽ вход / ${selectedChatModel.generatedCostRub} ₽ выход за 1 млн токенов` }}
          .ai-row__hint(v-else) Идентификатор модели у выбранного провайдера
        .ai-row__control
          BaseSelect(
            v-if='isSberCloud && chatModelOptions.length > 0',
            :model-value='form.model',
            :options='chatModelOptions',
            option-label='label',
            option-value='value',
            emit-value,
            map-options,
            @update:model-value='onChatModelSelect'
          )
          BaseInput(v-else, v-model='form.model', placeholder='GigaChat/GigaChat-4-708B-A41')

      template(v-if='!isSberCloud')
        .ai-row
          .ai-row__label
            .ai-row__name Стоимость токенов (₽ / 1 млн)
            .ai-row__hint Укажите 0 для бесплатных или локальных моделей
          .ai-row__control.ai-row__control--pair
            BaseInput(v-model.number='form.price_input_per_1m_rub', type='number', label='Вход (₽)')
            BaseInput(v-model.number='form.price_output_per_1m_rub', type='number', label='Выход (₽)')

    //- Секция 3: Голосовой ввод
    BaseCard.ai-section
      .ai-section__head-row
        .ai-section__head
          .ai-section__title Голосовой ввод
          .ai-section__sub Распознавание голосовых команд в чате на том же API-ключе
        q-toggle(v-model='form.voice_enabled')

      template(v-if='form.voice_enabled')
        .ai-row
          .ai-row__label
            .ai-row__name Модель распознавания речи
            .ai-row__hint(v-if='isSberCloud && selectedAudioModel')
              | Стоимость: {{ selectedAudioModel.generatedCostRub }} ₽/сек (списывается из общего лимита в рублях)
            .ai-row__hint(v-else) Модель транскрибации речи в текст
          .ai-row__control
            BaseSelect(
              v-if='isSberCloud && audioModelOptions.length > 0',
              :model-value='form.voice_model',
              :options='audioModelOptions',
              option-label='label',
              option-value='value',
              emit-value,
              map-options,
              @update:model-value='onVoiceModelSelect'
            )
            BaseInput(v-else, v-model='form.voice_model', placeholder='openai/whisper-large-v3')

        .ai-row
          .ai-row__label
            .ai-row__name Макс. длительность записи
            .ai-row__hint Ограничение длины одного голосового сообщения (в секундах)
          .ai-row__control
            BaseInput(v-model.number='form.voice_max_duration_sec', type='number', suffix='сек')

        template(v-if='!isSberCloud')
          .ai-row
            .ai-row__label
              .ai-row__name Цена голоса (₽ / сек)
              .ai-row__hint Тариф распознавания в рублях за секунду
            .ai-row__control
              BaseInput(v-model.number='form.voice_price_per_sec_rub', type='number', suffix='₽')
          .ai-row
            .ai-row__label
              .ai-row__name URL голосовой модели
              .ai-row__hint Оставьте пустым, чтобы использовать основной URL
            .ai-row__control
              BaseInput(v-model='form.voice_base_url', placeholder='Опционально')

    //- Секция 4: Ограничение частоты
    BaseCard.ai-section
      .ai-row.ai-row--single
        .ai-row__label
          .ai-row__name Защита от спама
          .ai-row__hint Максимальное число запросов к помощнику в минуту от одного пайщика
        .ai-row__control
          BaseInput(v-model.number='form.rate_limit_per_minute', type='number', suffix='запр/мин')

    .q-mt-md(v-if='testResult')
      BaseBanner(:variant='testResult.ok ? "pos" : "neg"')
        template(v-if='testResult.ok')
          | Подключение работает ({{ testResult.model }}, {{ testResult.latencyMs }} мс): {{ testResult.reply }}
        template(v-else)
          | Ошибка подключения: {{ testResult.error }}

  //- Липкий нижний бар по канону
  .ai-sticky-bar
    .ai-sticky-bar__inner
      BaseButton(variant='secondary', :loading='testing', @click='onTest') Проверить подключение
      BaseButton(variant='primary', :loading='saving', @click='onSave') Сохранить
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseCard,
  BaseInput,
  BaseSelect,
} from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import {
  aiAssistantApi,
  type AiProviderModel,
  type AiTestConnectionResult,
} from '../api/aiAssistantApi';
import { useAiAssistantStore } from '../model/useAiAssistantStore';

const aiStore = useAiAssistantStore();

const providerOptions = [
  { label: 'СберCloud / Cloud.ru (РФ)', value: 'sbercloud' },
  { label: 'Произвольный OpenAI-совместимый API', value: 'openai_compatible' },
];

const hasApiKey = ref(false);
const saving = ref(false);
const testing = ref(false);
const testResult = ref<AiTestConnectionResult | null>(null);

const modelsCatalog = ref<AiProviderModel[]>([]);
const loadingModels = ref(false);
const onlyRuModels = ref(true);
const onlyToolsModels = ref(false);

const form = reactive<Record<string, any>>({
  provider: 'sbercloud',
  base_url: 'https://foundation-models.api.cloud.ru/v1',
  model: 'GigaChat/GigaChat-4-708B-A41',
  api_key: '',
  price_input_per_1m_rub: 0,
  price_output_per_1m_rub: 0,
  voice_enabled: false,
  voice_base_url: '',
  voice_model: 'openai/whisper-large-v3',
  voice_price_per_sec_rub: 0.0061,
  voice_max_duration_sec: 120,
  rate_limit_per_minute: 20,
});

const isSberCloud = computed(() => form.provider === 'sbercloud');

function formatCtx(ctx: number): string {
  if (!ctx) return '';
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`;
  return `${Math.round(ctx / 1000)}K`;
}

function toSafeNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const selectedChatModel = computed(() =>
  modelsCatalog.value.find((m) => m.id === form.model) ?? null
);

const selectedAudioModel = computed(() =>
  modelsCatalog.value.find((m) => m.id === form.voice_model) ?? null
);

const chatModelOptions = computed(() =>
  modelsCatalog.value
    .filter((m) => m.category === 'chat')
    .filter((m) => (!onlyRuModels.value ? true : m.provider === 'cloud.ru' || m.provider === 'unknown'))
    .filter((m) => (!onlyToolsModels.value ? true : m.functionCalling))
    .map((m) => {
      const priceStr = m.isFree
        ? 'Бесплатно'
        : `${m.promptCostRub} / ${m.generatedCostRub} ₽`;
      const ctxStr = formatCtx(m.contextLength);
      return {
        value: m.id,
        label: `${m.name} · ${priceStr}${ctxStr ? ` · ${ctxStr}` : ''}`,
      };
    })
);

const audioModelOptions = computed(() =>
  modelsCatalog.value
    .filter((m) => m.category === 'audio')
    .map((m) => ({
      value: m.id,
      label: `${m.name} · ${m.generatedCostRub} ₽/сек`,
    }))
);

function onProviderChange(val: string | number | null) {
  if (val === 'sbercloud') {
    form.base_url = 'https://foundation-models.api.cloud.ru/v1';
    if (!form.model) form.model = 'GigaChat/GigaChat-4-708B-A41';
    void loadModels();
  }
}

function onChatModelSelect(val: string | number | null) {
  if (typeof val !== 'string') return;
  form.model = val;
  const found = modelsCatalog.value.find((m) => m.id === val);
  if (found) {
    form.price_input_per_1m_rub = found.promptCostRub;
    form.price_output_per_1m_rub = found.generatedCostRub;
  }
}

function onVoiceModelSelect(val: string | number | null) {
  if (typeof val !== 'string') return;
  form.voice_model = val;
  const found = modelsCatalog.value.find((m) => m.id === val);
  if (found && found.generatedCostRub > 0) {
    form.voice_price_per_sec_rub = found.generatedCostRub;
  }
}

async function loadModels() {
  loadingModels.value = true;
  try {
    modelsCatalog.value = await aiAssistantApi.listModels({
      baseUrl: form.base_url || undefined,
      apiKey: form.api_key || undefined,
    });
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : 'Не удалось загрузить каталог моделей');
  } finally {
    loadingModels.value = false;
  }
}

async function loadConfig() {
  try {
    const data = await aiAssistantApi.getAdminConfig();
    hasApiKey.value = data.hasApiKey;
    Object.assign(form, data.config);
    form.api_key = '';
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : 'Не удалось загрузить настройки');
  }
}

async function onSave() {
  saving.value = true;
  try {
    const baseUrl = isSberCloud.value
      ? 'https://foundation-models.api.cloud.ru/v1'
      : String(form.base_url || '').trim();
    const res = await aiAssistantApi.updateConfig({
      provider: form.provider,
      base_url: baseUrl,
      model: String(form.model || '').trim(),
      api_key: form.api_key,
      price_input_per_1m_rub: toSafeNum(form.price_input_per_1m_rub),
      price_output_per_1m_rub: toSafeNum(form.price_output_per_1m_rub),
      voice_enabled: Boolean(form.voice_enabled),
      voice_base_url: isSberCloud.value ? '' : String(form.voice_base_url || '').trim(),
      voice_model: String(form.voice_model || '').trim(),
      voice_price_per_sec_rub: toSafeNum(form.voice_price_per_sec_rub, 0.0061),
      voice_max_duration_sec: Math.max(5, Math.round(toSafeNum(form.voice_max_duration_sec, 120))),
      rate_limit_per_minute: Math.max(1, Math.round(toSafeNum(form.rate_limit_per_minute, 20))),
    });
    hasApiKey.value = res.hasApiKey;
    form.api_key = '';
    await aiStore.loadAccess();
    SuccessAlert('Настройки подключения сохранены');
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : 'Ошибка сохранения настроек');
  } finally {
    saving.value = false;
  }
}

async function onTest() {
  testing.value = true;
  testResult.value = null;
  try {
    testResult.value = await aiAssistantApi.testConnection({
      baseUrl: isSberCloud.value ? 'https://foundation-models.api.cloud.ru/v1' : form.base_url,
      model: form.model,
      apiKey: form.api_key || undefined,
    });
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : 'Ошибка проверки подключения');
  } finally {
    testing.value = false;
  }
}

onMounted(async () => {
  await loadConfig();
  if (isSberCloud.value) {
    void loadModels();
  }
});
</script>

<style scoped>
.ai-page {
  display: flex;
  flex-direction: column;
  min-height: 100%;
}
.ai-page__content {
  width: 100%;
  padding: var(--p-5);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.ai-section__head-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-3);
  margin-bottom: var(--p-3);
}
.ai-section__head {
  margin-bottom: var(--p-3);
}
.ai-section__head-row .ai-section__head {
  margin-bottom: 0;
}
.ai-section__title {
  font-size: var(--p-fs-h3, 16px);
  font-weight: 600;
  color: var(--p-ink);
}
.ai-section__sub {
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink-2);
  margin-top: 2px;
}

.ai-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-4);
  padding: var(--p-2) 0 var(--p-3);
  border-bottom: 1px solid var(--p-line);
}

.ai-row {
  display: grid;
  grid-template-columns: minmax(200px, 1fr) minmax(260px, 1.15fr);
  align-items: center;
  gap: var(--p-4);
  padding: var(--p-3) 0;
  border-top: 1px solid var(--p-line);
}
.ai-row--single {
  border-top: none;
  padding: 0;
}
.ai-row__name {
  font-size: var(--p-fs-body);
  font-weight: 500;
  color: var(--p-ink);
}
.ai-row__hint {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
  margin-top: 2px;
  line-height: 1.4;
}
.ai-row__control--pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--p-2);
}

.ai-sticky-bar {
  border-top: 1px solid var(--p-line);
  background: var(--p-canvas);
}
.ai-sticky-bar__inner {
  width: 100%;
  padding: var(--p-3) var(--p-5);
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2);
}

@media (max-width: 720px) {
  .ai-row {
    grid-template-columns: 1fr;
    gap: var(--p-2);
  }
}
</style>
