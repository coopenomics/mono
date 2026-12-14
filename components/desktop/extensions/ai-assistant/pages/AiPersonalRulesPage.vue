<template lang="pug">
.ai-page
  .ai-page__content
    BaseTable(
      v-if='overrides.length > 0',
      :rows='tableRows',
      :columns='overrideColumns',
      :loading='loading',
      row-key='username'
    )
      template(#cell-displayName='{ row }')
        span.ai-member-name {{ row.displayName }}
      template(#cell-enabled='{ row }')
        q-toggle(
          :model-value='row.enabled',
          :disable='saving',
          dense,
          @update:model-value='(v) => onToggleOverride(row.username, Boolean(v))'
        )
      template(#cell-daily_limit_rub='{ row }')
        span.t-mono {{ row.daily_limit_rub === 0 ? 'Безлимит' : `${row.daily_limit_rub} ₽` }}
      template(#cell-monthly_limit_rub='{ row }')
        span.t-mono {{ row.monthly_limit_rub === 0 ? 'Безлимит' : `${row.monthly_limit_rub} ₽` }}
      template(#cell-actions='{ row }')
        BaseButton(
          variant='secondary',
          size='sm',
          :disabled='saving',
          @click='onRemoveOverride(row)'
        )
          q-icon(name='delete_outline', size='16px')

    EmptyState(
      v-else-if='!loading',
      title='Персональных правил нет',
      body='Все пайщики работают по общим групповым лимитам. Нажмите «Добавить правило» в шапке, чтобы задать индивидуальный бюджет.'
    )

  //- Каноничный диалог добавления персонального правила (вызывается кнопкой в шапке)
  BaseDialog(v-model='dialogOpen', title='Персональное правило', size='sm')
    .ai-dialog-form
      BaseSelect(
        v-model='draft.username',
        :options='memberOptions',
        :loading='loadingMembers',
        label='Пайщик'
      )
      .row.q-col-gutter-md
        .col-6
          BaseInput(
            v-model.number='draft.daily_limit_rub',
            type='number',
            label='День (₽)'
          )
        .col-6
          BaseInput(
            v-model.number='draft.monthly_limit_rub',
            type='number',
            label='Месяц (₽)'
          )
      .ai-dialog-hint Значение 0 означает безлимит для выбранного пайщика.
    template(#footer)
      BaseButton(variant='ghost', :disabled='saving', @click='dialogOpen = false') Отмена
      BaseButton(
        variant='primary',
        :loading='saving',
        :disabled='!draft.username',
        @click='onConfirmAdd'
      ) Добавить
</template>

<script setup lang="ts">
import { computed, defineComponent, h, onMounted, reactive, ref } from 'vue';
import { QIcon } from 'quasar';
import {
  BaseButton,
  BaseDialog,
  BaseInput,
  BaseSelect,
  BaseTable,
  EmptyState,
  type BaseTableColumn,
} from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useHeaderActions } from 'src/shared/hooks';
import { useConfirm } from 'src/shared/lib/composables';
import { api as accountApi } from 'src/entities/Account/api';
import type { IAccount } from 'src/entities/Account/types';
import { aiAssistantApi } from '../api/aiAssistantApi';
import { useAiAssistantStore } from '../model/useAiAssistantStore';

const aiStore = useAiAssistantStore();
const { registerAction } = useHeaderActions();
const { confirm } = useConfirm();

type UserOverrideRow = {
  username: string;
  enabled: boolean;
  daily_limit_rub: number;
  monthly_limit_rub: number;
};

type OverrideTableRow = UserOverrideRow & {
  displayName: string;
};

const overrideColumns: BaseTableColumn<OverrideTableRow>[] = [
  { key: 'displayName', label: 'Пайщик', field: 'displayName', sortable: true },
  { key: 'enabled', label: 'Доступ', field: 'enabled', nowrap: true },
  { key: 'daily_limit_rub', label: 'День (₽)', field: 'daily_limit_rub', numeric: true },
  { key: 'monthly_limit_rub', label: 'Месяц (₽)', field: 'monthly_limit_rub', numeric: true },
  { key: 'actions', label: '', field: 'username', nowrap: true },
];

const loading = ref(true);
const saving = ref(false);
const loadingMembers = ref(false);
const dialogOpen = ref(false);
const overrides = ref<UserOverrideRow[]>([]);
const memberNames = ref<Record<string, string>>({});

const draft = reactive({
  username: '',
  daily_limit_rub: 100,
  monthly_limit_rub: 1000,
});

function formatAccountFio(acc: IAccount): string {
  const pa = acc.private_account;
  if (pa?.individual_data) {
    const d = pa.individual_data;
    const fio = [d.last_name, d.first_name, d.middle_name].filter(Boolean).join(' ').trim();
    if (fio) return fio;
  }
  if (pa?.entrepreneur_data) {
    const d = pa.entrepreneur_data;
    const fio = [d.last_name, d.first_name, d.middle_name].filter(Boolean).join(' ').trim();
    if (fio) return `ИП ${fio}`;
  }
  if (pa?.organization_data) {
    const org = pa.organization_data.short_name || pa.organization_data.full_name;
    if (org) return org;
  }
  return acc.username;
}

const memberOptions = computed(() =>
  Object.entries(memberNames.value)
    .map(([username, label]) => ({ value: username, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ru'))
);

const tableRows = computed<OverrideTableRow[]>(() =>
  overrides.value.map((row) => ({
    ...row,
    displayName: memberNames.value[row.username] || row.username,
  }))
);

function toSafeNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function openAddDialog() {
  draft.username = '';
  draft.daily_limit_rub = 100;
  draft.monthly_limit_rub = 1000;
  dialogOpen.value = true;
}

const AddRuleHeaderButton = defineComponent({
  name: 'AddRuleHeaderButton',
  setup() {
    return () =>
      h(
        BaseButton,
        { variant: 'primary', size: 'sm', onClick: openAddDialog },
        () => [h(QIcon, { name: 'add', size: '16px' }), h('span', { class: 'q-ml-xs' }, 'Добавить правило')]
      );
  },
});

async function loadMembers() {
  loadingMembers.value = true;
  try {
    const res = await accountApi.getAccounts({ options: { page: 1, limit: 200 } });
    const map: Record<string, string> = {};
    for (const acc of res.items ?? []) {
      map[acc.username] = formatAccountFio(acc);
    }
    memberNames.value = map;
  } catch {
    // Если реестр не загрузился, таблица покажет исходные идентификаторы
  } finally {
    loadingMembers.value = false;
  }
}

async function loadConfig() {
  loading.value = true;
  try {
    const data = await aiAssistantApi.getAdminConfig();
    overrides.value = Array.isArray(data.config.user_overrides) ? data.config.user_overrides : [];
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : 'Не удалось загрузить персональные правила');
  } finally {
    loading.value = false;
  }
}

async function persistOverrides(nextList: UserOverrideRow[], successText: string) {
  saving.value = true;
  try {
    await aiAssistantApi.updateConfig({ user_overrides: nextList });
    overrides.value = nextList;
    await aiStore.loadAccess();
    SuccessAlert(successText);
    return true;
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : 'Ошибка сохранения правил');
    return false;
  } finally {
    saving.value = false;
  }
}

async function onConfirmAdd() {
  const username = String(draft.username || '').trim();
  if (!username) return;
  const item: UserOverrideRow = {
    username,
    enabled: true,
    daily_limit_rub: toSafeNum(draft.daily_limit_rub),
    monthly_limit_rub: toSafeNum(draft.monthly_limit_rub),
  };
  const nextList = overrides.value.filter((u) => u.username !== username);
  nextList.push(item);
  const ok = await persistOverrides(nextList, 'Персональное правило добавлено');
  if (ok) {
    dialogOpen.value = false;
  }
}

async function onToggleOverride(username: string, enabled: boolean) {
  const nextList = overrides.value.map((u) => (u.username === username ? { ...u, enabled } : u));
  await persistOverrides(nextList, enabled ? 'Доступ включён' : 'Доступ отключён');
}

async function onRemoveOverride(row: OverrideTableRow) {
  if (
    !(await confirm({
      title: 'Удалить персональное правило?',
      message: `Пайщик «${row.displayName}» вернётся к общим лимитам своей группы.`,
      confirmLabel: 'Удалить',
      danger: true,
    }))
  ) {
    return;
  }
  const nextList = overrides.value.filter((u) => u.username !== row.username);
  await persistOverrides(nextList, 'Персональное правило удалено');
}

onMounted(() => {
  registerAction({
    id: 'ai-personal-rules-add',
    component: AddRuleHeaderButton,
    order: 0,
  });
  void Promise.all([loadConfig(), loadMembers()]);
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

.ai-member-name {
  font-weight: 500;
  color: var(--p-ink);
}

.ai-dialog-form {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}
.ai-dialog-hint {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
}
</style>
