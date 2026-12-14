<template lang="pug">
.ai-page
  .ai-page__content
    BaseBanner.q-mb-md(variant='info')
      | {{ $t('aiAssistant.connection.infoBanner') }}

    //- Секция 1: Провайдер и API-ключ
    BaseCard.ai-section
      .ai-section__head
        .ai-section__title {{ $t('aiAssistant.connection.providerSectionTitle') }}
        .ai-section__sub {{ $t('aiAssistant.connection.providerSectionSub') }}

      .ai-row
        .ai-row__label
          .ai-row__name {{ $t('aiAssistant.connection.providerLabel') }}
          .ai-row__hint {{ $t('aiAssistant.connection.providerHint') }}
        .ai-row__control
          BaseSelect(
            v-model='form.provider',
            :options='providerOptions',
            @update:model-value='onProviderChange'
          )

      .ai-row(v-if='!isSberCloud')
        .ai-row__label
          .ai-row__name {{ $t('aiAssistant.connection.baseUrlLabel') }}
          .ai-row__hint {{ $t('aiAssistant.connection.baseUrlHint') }}
        .ai-row__control
          BaseInput(v-model='form.base_url', placeholder='https://api.example.com/v1')

      .ai-row
        .ai-row__label
          .row.items-center.q-gutter-xs
            span.ai-row__name {{ $t('aiAssistant.connection.apiKeyLabel') }}
            BaseBadge(:variant='hasApiKey ? "pos" : "neutral"') {{ hasApiKey ? $t('aiAssistant.connection.apiKeySet') : $t('aiAssistant.connection.apiKeyUnset') }}
          .ai-row__hint {{ $t('aiAssistant.connection.apiKeyHint') }}
        .ai-row__control
          BaseInput(
            v-model='form.api_key',
            type='password',
            :placeholder='hasApiKey ? $t("aiAssistant.connection.apiKeyPlaceholderReplace") : $t("aiAssistant.connection.apiKeyPlaceholderNew")'
          )

    //- Секция 2: Текстовая модель
    BaseCard.ai-section
      .ai-section__head-row
        .ai-section__head
          .ai-section__title {{ $t('aiAssistant.connection.textModelSectionTitle') }}
          .ai-section__sub {{ $t('aiAssistant.connection.textModelSectionSub') }}
        BaseButton(
          v-if='isSberCloud',
          variant='secondary',
          size='sm',
          :loading='loadingModels',
          @click='loadModels'
        )
          q-icon(name='refresh', size='15px')
          span.q-ml-xs {{ $t('aiAssistant.connection.refreshCatalog') }}

      .ai-filters(v-if='isSberCloud')
        q-toggle(v-model='onlyRuModels', dense, :label='$t("aiAssistant.connection.onlyRuModels")')
        q-toggle(v-model='onlyToolsModels', dense, :label='$t("aiAssistant.connection.onlyToolsModels")')

      .ai-row
        .ai-row__label
          .ai-row__name {{ $t('aiAssistant.connection.chatModelLabel') }}
          .ai-row__hint(v-if='isSberCloud && selectedChatModel')
            | {{ $t('aiAssistant.connection.chatModelCtx', { ctx: formatCtx(selectedChatModel.contextLength) || '—', price: selectedChatModel.isFree ? $t('aiAssistant.connection.freePrice') : $t('aiAssistant.connection.paidChatPrice', { prompt: selectedChatModel.promptCostRub, gen: selectedChatModel.generatedCostRub }) }) }}
          .ai-row__hint(v-else) {{ $t('aiAssistant.connection.chatModelHint') }}
        .ai-row__control
          BaseSelect(
            v-if='isSberCloud && chatModelOptions.length > 0',
            :model-value='form.model',
            :options='chatModelOptions',
            @update:model-value='onChatModelSelect'
          )
          BaseInput(v-else, v-model='form.model', placeholder='GigaChat/GigaChat-4-708B-A41')

      template(v-if='!isSberCloud')
        .ai-row
          .ai-row__label
            .ai-row__name {{ $t('aiAssistant.connection.tokenPriceLabel') }}
            .ai-row__hint {{ $t('aiAssistant.connection.tokenPriceHint') }}
          .ai-row__control.ai-row__control--pair
            BaseInput(v-model.number='form.price_input_per_1m_rub', type='number', :label='$t("aiAssistant.connection.inputPriceLabel")')
            BaseInput(v-model.number='form.price_output_per_1m_rub', type='number', :label='$t("aiAssistant.connection.outputPriceLabel")')

    //- Секция 3: Голосовой ввод
    BaseCard.ai-section
      .ai-section__head-row
        .ai-section__head
          .ai-section__title {{ $t('aiAssistant.connection.voiceSectionTitle') }}
          .ai-section__sub {{ $t('aiAssistant.connection.voiceSectionSub') }}
        q-toggle(v-model='form.voice_enabled')

      template(v-if='form.voice_enabled')
        .ai-row
          .ai-row__label
            .ai-row__name {{ $t('aiAssistant.connection.voiceModelLabel') }}
            .ai-row__hint(v-if='isSberCloud && selectedAudioModel')
              | {{ $t('aiAssistant.connection.voiceModelCost', { cost: selectedAudioModel.generatedCostRub }) }}
            .ai-row__hint(v-else) {{ $t('aiAssistant.connection.voiceModelHint') }}
          .ai-row__control
            BaseSelect(
              v-if='isSberCloud && audioModelOptions.length > 0',
              :model-value='form.voice_model',
              :options='audioModelOptions',
              @update:model-value='onVoiceModelSelect'
            )
            BaseInput(v-else, v-model='form.voice_model', placeholder='openai/whisper-large-v3')

        .ai-row
          .ai-row__label
            .ai-row__name {{ $t('aiAssistant.connection.voiceMaxDurLabel') }}
            .ai-row__hint {{ $t('aiAssistant.connection.voiceMaxDurHint') }}
          .ai-row__control
            BaseInput(v-model.number='form.voice_max_duration_sec', type='number', :suffix='$t("aiAssistant.connection.secSuffix")')

        template(v-if='!isSberCloud')
          .ai-row
            .ai-row__label
              .ai-row__name {{ $t('aiAssistant.connection.voicePriceLabel') }}
              .ai-row__hint {{ $t('aiAssistant.connection.voicePriceHint') }}
            .ai-row__control
              BaseInput(v-model.number='form.voice_price_per_sec_rub', type='number', suffix='₽')
          .ai-row
            .ai-row__label
              .ai-row__name {{ $t('aiAssistant.connection.voiceUrlLabel') }}
              .ai-row__hint {{ $t('aiAssistant.connection.voiceUrlHint') }}
            .ai-row__control
              BaseInput(v-model='form.voice_base_url', :placeholder='$t("aiAssistant.connection.optionalPlaceholder")')

    //- Секция 4: Ограничение частоты
    BaseCard.ai-section
      .ai-row.ai-row--single
        .ai-row__label
          .ai-row__name {{ $t('aiAssistant.connection.rateLimitTitle') }}
          .ai-row__hint {{ $t('aiAssistant.connection.rateLimitHint') }}
        .ai-row__control
          BaseInput(v-model.number='form.rate_limit_per_minute', type='number', :suffix='$t("aiAssistant.connection.rateLimitSuffix")')

    .q-mt-md(v-if='testResult')
      BaseBanner(:variant='testResult.ok ? "pos" : "neg"')
        template(v-if='testResult.ok')
          | {{ $t('aiAssistant.connection.testOk', { model: testResult.model, latencyMs: testResult.latencyMs, reply: testResult.reply }) }}
        template(v-else)
          | {{ $t('aiAssistant.connection.testFail', { error: testResult.error }) }}

  //- Липкий нижний бар по канону
  .ai-sticky-bar
    .ai-sticky-bar__inner
      BaseButton(variant='secondary', :loading='testing', @click='onTest') {{ $t('aiAssistant.connection.testBtn') }}
      BaseButton(variant='primary', :loading='saving', @click='onSave') {{ $t('aiAssistant.connection.saveBtn') }}
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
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
import { t } from '../i18n';

const aiStore = useAiAssistantStore();

const providerOptions = computed(() => [
  { label: t('aiAssistant.connection.providerSbercloud'), value: 'sbercloud' },
  { label: t('aiAssistant.connection.providerOpenai'), value: 'openai_compatible' },
]);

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

function parseNonNegativeNum(v: unknown, fallback = 0): number | null {
  if (v === '' || v === null || v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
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
        ? t('aiAssistant.connection.freePrice')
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
      label: t('aiAssistant.connection.voiceOptionCost', { name: m.name, cost: m.generatedCostRub }),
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
    FailAlert(err instanceof Error ? err.message : t('aiAssistant.connection.loadModelsError'));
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
    FailAlert(err instanceof Error ? err.message : t('aiAssistant.connection.loadConfigError'));
  }
}

function buildValidatedConfigPayload(): Record<string, unknown> | null {
  const priceInput = parseNonNegativeNum(form.price_input_per_1m_rub, 0);
  const priceOutput = parseNonNegativeNum(form.price_output_per_1m_rub, 0);
  const voicePrice = parseNonNegativeNum(form.voice_price_per_sec_rub, 0.0061);
  const voiceMaxDurRaw = parseNonNegativeNum(form.voice_max_duration_sec, 120);
  const rateLimitRaw = parseNonNegativeNum(form.rate_limit_per_minute, 20);

  if ([priceInput, priceOutput, voicePrice, voiceMaxDurRaw, rateLimitRaw].some((v) => v === null)) {
    FailAlert(t('aiAssistant.connection.invalidNumbers'));
    return null;
  }

  const voiceMaxDur = Math.min(600, Math.max(5, Math.round(voiceMaxDurRaw!)));
  const rateLimit = Math.min(120, Math.max(1, Math.round(rateLimitRaw!)));
  form.voice_max_duration_sec = voiceMaxDur;
  form.rate_limit_per_minute = rateLimit;

  const baseUrl = isSberCloud.value
    ? 'https://foundation-models.api.cloud.ru/v1'
    : String(form.base_url || '').trim();

  return {
    provider: form.provider,
    base_url: baseUrl,
    model: String(form.model || '').trim(),
    api_key: form.api_key,
    price_input_per_1m_rub: priceInput,
    price_output_per_1m_rub: priceOutput,
    voice_enabled: Boolean(form.voice_enabled),
    voice_base_url: isSberCloud.value ? '' : String(form.voice_base_url || '').trim(),
    voice_model: String(form.voice_model || '').trim(),
    voice_price_per_sec_rub: voicePrice,
    voice_max_duration_sec: voiceMaxDur,
    rate_limit_per_minute: rateLimit,
  };
}

async function onSave() {
  const payload = buildValidatedConfigPayload();
  if (!payload) return;

  saving.value = true;
  try {
    const res = await aiAssistantApi.updateConfig(payload);
    hasApiKey.value = res.hasApiKey;
    form.api_key = '';
    await aiStore.loadAccess();
    SuccessAlert(t('aiAssistant.connection.saveSuccess'));
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : t('aiAssistant.connection.saveError'));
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
    FailAlert(err instanceof Error ? err.message : t('aiAssistant.connection.testError'));
  } finally {
    testing.value = false;
  }
}

useLiveReload([{ code: 'core', table: 'extensions' }], () => {
  if (!saving.value) {
    void loadConfig();
  }
});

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
  flex: 1;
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
  position: sticky;
  bottom: 0;
  z-index: 2;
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
