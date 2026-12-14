<template lang="pug">
.ai-settings-page.q-pa-md
  PageTabs(:active-key='activeTab', :tabs='tabs', hoist, @select='(tab) => (activeTab = tab.key)')

  //- Вкладка 1: Подключение провайдера и голос
  .q-mt-md(v-if='activeTab === "connection"')
    BaseBanner.q-mb-md(variant='info')
      | Приложение бесплатно и работает по вашему API-ключу (BYOK). Для работы в контуре РФ (152-ФЗ) используйте СберCloud / Cloud.ru (например, GigaChat-4-708B-A41 и Whisper v3).

    BaseCard
      .row.q-col-gutter-md
        .col-12.col-md-6
          BaseSelect(
            v-model='form.provider',
            :options='providerOptions',
            option-label='label',
            option-value='value',
            emit-value,
            map-options,
            label='Провайдер LLM',
            @update:model-value='onProviderChange'
          )
        .col-12.col-md-6
          BaseInput(v-model='form.base_url', label='Базовый URL API')
        .col-12.col-md-6
          BaseInput(v-model='form.model', label='Текстовая модель')
        .col-12.col-md-6
          BaseInput(
            v-model='form.api_key',
            type='password',
            :label='hasApiKey ? "API-ключ (задан — введите новый для замены)" : "API-ключ провайдера"'
          )
        .col-12.col-md-4
          BaseInput(
            v-model.number='form.price_input_per_1m_rub',
            type='number',
            label='Цена входа (₽ / 1 млн токенов)'
          )
        .col-12.col-md-4
          BaseInput(
            v-model.number='form.price_output_per_1m_rub',
            type='number',
            label='Цена выхода (₽ / 1 млн токенов)'
          )
        .col-12.col-md-4
          BaseInput(
            v-model.number='form.rate_limit_per_minute',
            type='number',
            label='Запросов в минуту на пайщика'
          )

      q-separator.q-my-md

      .row.items-center.justify-between.q-mb-sm
        .text-subtitle1.text-weight-medium Голосовой ввод (Whisper)
        q-toggle(v-model='form.voice_enabled', label='Включить микрофон в чате')

      .row.q-col-gutter-md(v-if='form.voice_enabled')
        .col-12.col-md-4
          BaseInput(v-model='form.voice_model', label='Модель распознавания')
        .col-12.col-md-4
          BaseInput(
            v-model.number='form.voice_price_per_sec_rub',
            type='number',
            step='0.001',
            label='Цена голоса (₽ / сек)'
          )
        .col-12.col-md-4
          BaseInput(
            v-model.number='form.voice_max_duration_sec',
            type='number',
            label='Макс. длительность записи (сек)'
          )
        .col-12
          BaseInput(
            v-model='form.voice_base_url',
            label='URL голосовой модели (оставьте пустым для основного URL и ключа)'
          )

      .q-mt-md(v-if='testResult')
        BaseBanner(:variant='testResult.ok ? "pos" : "neg"')
          template(v-if='testResult.ok')
            | Подключение успешно ({{ testResult.model }}, {{ testResult.latencyMs }} мс): {{ testResult.reply }}
          template(v-else)
            | Ошибка подключения: {{ testResult.error }}

      .row.justify-end.q-gutter-sm.q-mt-md
        BaseButton(variant='secondary', :loading='testing', @click='onTest') Проверить подключение
        BaseButton(variant='primary', :loading='saving', @click='onSave') Сохранить

  //- Вкладка 2: Доступ и конструктор лимитов в рублях
  .q-mt-md(v-if='activeTab === "quotas"')
    BaseBanner.q-mb-md(variant='info')
      | Лимиты задаются в рублях. Если цена модели равна 0 ₽ (бесплатное превью), денежные ограничения не блокируют работу. Значение 0 в поле лимита означает безлимит для включённой группы.

    .row.q-col-gutter-md
      .col-12.col-md-4(v-for='grp in groupDefs', :key='grp.key')
        BaseCard
          .row.items-center.justify-between.q-mb-sm
            .text-subtitle1.text-weight-medium {{ grp.title }}
            q-toggle(
              v-model='form.group_quotas[grp.key].enabled',
              :disable='grp.key === "chairman"'
            )
          .q-gutter-sm
            BaseInput(
              v-model.number='form.group_quotas[grp.key].monthly_group_limit_rub',
              type='number',
              label='Месячный бюджет на группу (₽)'
            )
            BaseInput(
              v-model.number='form.group_quotas[grp.key].daily_user_limit_rub',
              type='number',
              label='Дневной лимит на человека (₽)'
            )

    BaseCard.q-mt-md
      .row.items-center.justify-between.q-mb-md
        .text-subtitle1.text-weight-medium Персональные переопределения пайщиков
      .row.q-col-gutter-sm.items-end.q-mb-md
        .col-12.col-md-4
          BaseInput(v-model='newOverride.username', label='Логин пайщика (username)')
        .col-6.col-md-3
          BaseInput(v-model.number='newOverride.daily_limit_rub', type='number', label='Дневной лимит (₽)')
        .col-6.col-md-3
          BaseInput(v-model.number='newOverride.monthly_limit_rub', type='number', label='Месячный лимит (₽)')
        .col-12.col-md-2
          BaseButton(variant='secondary', @click='onAddOverride') Добавить

      BaseTable(
        v-if='form.user_overrides.length > 0',
        :rows='form.user_overrides',
        :columns='overrideColumns',
        row-key='username'
      )
        template(#cell-enabled='{ row }')
          BaseBadge(:variant='row.enabled ? "pos" : "neg"') {{ row.enabled ? 'Включён' : 'Отключён' }}
        template(#cell-actions='{ row }')
          BaseButton(variant='ghost', size='sm', @click='onRemoveOverride(row.username)')
            q-icon(name='delete_outline', size='16px')

      EmptyState(
        v-else,
        title='Персональных правил нет',
        description='Все пайщики работают по групповым правилам выше.'
      )

    .row.justify-end.q-mt-md
      BaseButton(variant='primary', :loading='saving', @click='onSave') Сохранить лимиты

  //- Вкладка 3: Аналитика расходов
  .q-mt-md(v-if='activeTab === "analytics"')
    .row.q-col-gutter-md.items-end.q-mb-md
      .col-12.col-md-3
        BaseInput(v-model='analyticsMonth', label='Месяц (YYYY-MM)')
      .col-12.col-md-3
        BaseButton(variant='secondary', :loading='loadingAnalytics', @click='loadAnalytics') Обновить

    BaseCard.q-mb-md(v-if='analytics')
      DataRow(align='spread', label='Всего расходов за месяц', :value='`${analytics.totalCostRub.toFixed(2)} ₽`')
      DataRow(align='spread', label='Всего запросов', :value='String(analytics.totalRequests)')
      DataRow(align='spread', label='Входных / выходных токенов', :value='`${analytics.totalInputTokens.toLocaleString("ru-RU")} / ${analytics.totalOutputTokens.toLocaleString("ru-RU")}`')
      DataRow(align='spread', label='Распознано голоса', :value='`${analytics.totalAudioSeconds.toFixed(1)} сек`')

    BaseTable(
      v-if='analytics && analytics.byUsers.length > 0',
      :rows='analytics.byUsers',
      :columns='analyticsColumns',
      row-key='username'
    )
      template(#cell-costRub='{ row }')
        span.t-mono {{ Number(row.costRub).toFixed(4) }} ₽

    EmptyState(
      v-else-if='!loadingAnalytics',
      title='За выбранный период данных нет',
      description='Здесь отобразится расход каждого пайщика в рублях, токенах и секундах аудио.'
    )
</template>

<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseCard,
  BaseInput,
  BaseSelect,
  BaseTable,
  DataRow,
  EmptyState,
  PageTabs,
} from '@coopenomics/ui-kit';
import {
  aiAssistantApi,
  type AiTestConnectionResult,
  type AiUsageSummary,
} from '../api/aiAssistantApi';

const activeTab = ref('connection');
const tabs = [
  { key: 'connection', label: 'Подключение', icon: 'hub' },
  { key: 'quotas', label: 'Доступ и лимиты', icon: 'payments' },
  { key: 'analytics', label: 'Аналитика', icon: 'analytics' },
];

const providerOptions = [
  { label: 'СберCloud / Cloud.ru (РФ, 152-ФЗ)', value: 'sbercloud' },
  { label: 'Произвольный OpenAI-совместимый API', value: 'openai_compatible' },
];

const groupDefs = [
  { key: 'participants', title: 'Пайщики' },
  { key: 'council', title: 'Члены совета' },
  { key: 'chairman', title: 'Председатель' },
] as const;

const overrideColumns = [
  { key: 'username', label: 'Пайщик', field: 'username' },
  { key: 'enabled', label: 'Доступ', field: 'enabled' },
  { key: 'daily_limit_rub', label: 'День (₽)', field: 'daily_limit_rub', numeric: true },
  { key: 'monthly_limit_rub', label: 'Месяц (₽)', field: 'monthly_limit_rub', numeric: true },
  { key: 'actions', label: '', field: 'username' },
];

const analyticsColumns = [
  { key: 'username', label: 'Пайщик', field: 'username', sortable: true },
  { key: 'roleGroup', label: 'Группа', field: 'roleGroup' },
  { key: 'requestsCount', label: 'Запросов', field: 'requestsCount', numeric: true, sortable: true },
  { key: 'inputTokens', label: 'Вход (ток.)', field: 'inputTokens', numeric: true },
  { key: 'outputTokens', label: 'Выход (ток.)', field: 'outputTokens', numeric: true },
  { key: 'audioSeconds', label: 'Голос (сек)', field: 'audioSeconds', numeric: true },
  { key: 'costRub', label: 'Расход (₽)', field: 'costRub', numeric: true, sortable: true },
];

const hasApiKey = ref(false);
const saving = ref(false);
const testing = ref(false);
const testResult = ref<AiTestConnectionResult | null>(null);

const form = reactive<Record<string, any>>({
  provider: 'sbercloud',
  base_url: 'https://foundation-models.api.cloud.ru/v1',
  model: 'GigaChat-4-708B-A41',
  api_key: '',
  price_input_per_1m_rub: 0,
  price_output_per_1m_rub: 0,
  voice_enabled: false,
  voice_base_url: '',
  voice_model: 'openai/whisper-large-v3',
  voice_price_per_sec_rub: 0.01,
  voice_max_duration_sec: 120,
  rate_limit_per_minute: 20,
  group_quotas: {
    participants: { enabled: false, monthly_group_limit_rub: 0, daily_user_limit_rub: 0 },
    council: { enabled: true, monthly_group_limit_rub: 5000, daily_user_limit_rub: 300 },
    chairman: { enabled: true, monthly_group_limit_rub: 0, daily_user_limit_rub: 0 },
  },
  user_overrides: [] as Array<{
    username: string;
    enabled: boolean;
    daily_limit_rub: number;
    monthly_limit_rub: number;
  }>,
});

const newOverride = reactive({
  username: '',
  daily_limit_rub: 100,
  monthly_limit_rub: 1000,
});

const analyticsMonth = ref(new Date().toISOString().slice(0, 7));
const analytics = ref<AiUsageSummary | null>(null);
const loadingAnalytics = ref(false);

function onProviderChange(val: string) {
  if (val === 'sbercloud' && !form.base_url) {
    form.base_url = 'https://foundation-models.api.cloud.ru/v1';
    form.model = 'GigaChat-4-708B-A41';
  }
}

async function loadConfig() {
  const data = await aiAssistantApi.getAdminConfig();
  hasApiKey.value = data.hasApiKey;
  Object.assign(form, data.config);
  form.api_key = '';
}

async function onSave() {
  saving.value = true;
  try {
    const res = await aiAssistantApi.updateConfig({ ...form });
    hasApiKey.value = res.hasApiKey;
    form.api_key = '';
  } finally {
    saving.value = false;
  }
}

async function onTest() {
  testing.value = true;
  testResult.value = null;
  try {
    testResult.value = await aiAssistantApi.testConnection({
      baseUrl: form.base_url,
      model: form.model,
      apiKey: form.api_key || undefined,
    });
  } finally {
    testing.value = false;
  }
}

function onAddOverride() {
  const username = newOverride.username.trim();
  if (!username) return;
  const idx = form.user_overrides.findIndex((u: { username: string }) => u.username === username);
  const item = {
    username,
    enabled: true,
    daily_limit_rub: Number(newOverride.daily_limit_rub || 0),
    monthly_limit_rub: Number(newOverride.monthly_limit_rub || 0),
  };
  if (idx >= 0) form.user_overrides[idx] = item;
  else form.user_overrides.push(item);
  newOverride.username = '';
}

function onRemoveOverride(username: string) {
  form.user_overrides = form.user_overrides.filter((u: { username: string }) => u.username !== username);
}

async function loadAnalytics() {
  loadingAnalytics.value = true;
  try {
    analytics.value = await aiAssistantApi.getAnalytics({ yearMonth: analyticsMonth.value });
  } finally {
    loadingAnalytics.value = false;
  }
}

watch(activeTab, (tab) => {
  if (tab === 'analytics' && !analytics.value) {
    void loadAnalytics();
  }
});

onMounted(() => {
  void loadConfig();
});
</script>
