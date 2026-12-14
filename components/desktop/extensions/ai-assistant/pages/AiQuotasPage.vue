<template lang="pug">
.ai-page
  .ai-page__content
    BaseBanner(variant='info')
      | Лимиты задаются в рублях и действуют на общий расход (текст + голос). Если текстовая модель бесплатная (0 ₽), списывается только распознавание речи. Значение 0 в поле лимита означает безлимит для включённой группы.

    BaseCard
      .ai-section__head
        .ai-section__title Групповые лимиты
        .ai-section__sub Управляйте доступом и бюджетом в рублях для каждой группы кооператива

      .ai-quota-row(
        v-for='grp in groupDefs',
        :key='grp.key',
        :class='{ "ai-quota-row--off": !form.group_quotas[grp.key].enabled }'
      )
        .ai-quota-row__left
          q-toggle.ai-quota-row__toggle(
            v-model='form.group_quotas[grp.key].enabled',
            :disable='grp.key === "chairman"',
            dense
          )
          .ai-quota-row__meta
            .ai-quota-row__name {{ grp.title }}
            .ai-quota-row__hint {{ grp.hint }}

        .ai-quota-row__inputs(v-if='form.group_quotas[grp.key].enabled')
          BaseInput(
            v-model.number='form.group_quotas[grp.key].monthly_group_limit_rub',
            type='number',
            label='Месяц на группу (₽)'
          )
          BaseInput(
            v-model.number='form.group_quotas[grp.key].daily_user_limit_rub',
            type='number',
            label='День на человека (₽)'
          )
        .ai-quota-row__disabled(v-else)
          BaseBadge(variant='neutral') Доступ отключён

    .ai-actions-bar
      BaseButton(variant='primary', :loading='saving', @click='onSave') Сохранить лимиты
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseCard,
  BaseInput,
} from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { aiAssistantApi } from '../api/aiAssistantApi';
import { useAiAssistantStore } from '../model/useAiAssistantStore';

const aiStore = useAiAssistantStore();

const groupDefs = [
  { key: 'participants', title: 'Пайщики', hint: 'Все активные пайщики кооператива (например, для Стола заказов)' },
  { key: 'council', title: 'Члены совета', hint: 'Участники совета кооператива' },
  { key: 'chairman', title: 'Председатель', hint: 'Всегда имеет доступ к помощнику' },
] as const;

const saving = ref(false);

const form = reactive({
  group_quotas: {
    participants: { enabled: false, monthly_group_limit_rub: 0, daily_user_limit_rub: 0 },
    council: { enabled: true, monthly_group_limit_rub: 5000, daily_user_limit_rub: 300 },
    chairman: { enabled: true, monthly_group_limit_rub: 0, daily_user_limit_rub: 0 },
  },
});

function toSafeNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

async function loadConfig() {
  try {
    const data = await aiAssistantApi.getAdminConfig();
    if (data.config.group_quotas) {
      Object.assign(form.group_quotas, data.config.group_quotas);
    }
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : 'Не удалось загрузить лимиты');
  }
}

async function onSave() {
  saving.value = true;
  try {
    await aiAssistantApi.updateConfig({
      group_quotas: {
        participants: {
          enabled: Boolean(form.group_quotas.participants.enabled),
          monthly_group_limit_rub: toSafeNum(form.group_quotas.participants.monthly_group_limit_rub),
          daily_user_limit_rub: toSafeNum(form.group_quotas.participants.daily_user_limit_rub),
        },
        council: {
          enabled: Boolean(form.group_quotas.council.enabled),
          monthly_group_limit_rub: toSafeNum(form.group_quotas.council.monthly_group_limit_rub),
          daily_user_limit_rub: toSafeNum(form.group_quotas.council.daily_user_limit_rub),
        },
        chairman: {
          enabled: true,
          monthly_group_limit_rub: toSafeNum(form.group_quotas.chairman.monthly_group_limit_rub),
          daily_user_limit_rub: toSafeNum(form.group_quotas.chairman.daily_user_limit_rub),
        },
      },
    });
    await aiStore.loadAccess();
    SuccessAlert('Групповые лимиты сохранены');
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : 'Ошибка сохранения лимитов');
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void loadConfig();
});
</script>

<style scoped>
.ai-page__content {
  width: 100%;
  padding: var(--p-5);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.ai-section__head {
  margin-bottom: var(--p-3);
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

.ai-quota-row {
  display: grid;
  grid-template-columns: minmax(260px, 1fr) 420px;
  align-items: center;
  gap: var(--p-4);
  padding: var(--p-4) 0;
  border-top: 1px solid var(--p-line);
}
.ai-quota-row--off .ai-quota-row__name {
  color: var(--p-ink-2);
}
.ai-quota-row__left {
  display: flex;
  align-items: center;
  gap: var(--p-3);
  min-width: 0;
}
.ai-quota-row__toggle {
  flex: 0 0 auto;
}
.ai-quota-row__meta {
  min-width: 0;
}
.ai-quota-row__name {
  font-size: var(--p-fs-body);
  font-weight: 500;
  color: var(--p-ink);
}
.ai-quota-row__hint {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
  margin-top: 2px;
  line-height: 1.4;
}
.ai-quota-row__inputs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--p-3);
}
.ai-quota-row__disabled {
  display: flex;
  justify-content: flex-end;
}

.ai-actions-bar {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2);
  padding-top: var(--p-2);
}

@media (max-width: 820px) {
  .ai-quota-row {
    grid-template-columns: 1fr;
    gap: var(--p-3);
  }
  .ai-quota-row__disabled {
    justify-content: flex-start;
  }
}
</style>
