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
        span.t-mono {{ row.daily_limit_rub === 0 ? $t('aiAssistant.personalRules.unlimited') : `${row.daily_limit_rub} ₽` }}
      template(#cell-monthly_limit_rub='{ row }')
        span.t-mono {{ row.monthly_limit_rub === 0 ? $t('aiAssistant.personalRules.unlimited') : `${row.monthly_limit_rub} ₽` }}
      template(#cell-actions='{ row }')
        .ai-row-actions
          BaseButton(
            variant='secondary',
            size='sm',
            :disabled='saving',
            :title='$t("aiAssistant.personalRules.editRule")',
            @click='openEditDialog(row)'
          )
            q-icon(name='edit', size='16px')
          BaseButton(
            variant='secondary',
            size='sm',
            :disabled='saving',
            :title='$t("aiAssistant.personalRules.deleteRule")',
            @click='onRemoveOverride(row)'
          )
            q-icon(name='delete_outline', size='16px')

    EmptyState(
      v-else-if='!loading',
      :title='$t("aiAssistant.personalRules.emptyTitle")',
      :body='$t("aiAssistant.personalRules.emptyBody")'
    )

  //- Каноничный диалог добавления/редактирования персонального правила (вызывается кнопкой в шапке)
  BaseDialog(
    v-model='dialogOpen',
    :title='editingUsername ? $t("aiAssistant.personalRules.dialogTitleEdit") : $t("aiAssistant.personalRules.dialogTitleAdd")',
    size='sm'
  )
    .ai-dialog-form
      BaseInput(
        v-if='editingUsername !== null',
        :model-value='editingMemberDisplay',
        disabled,
        :label='$t("aiAssistant.personalRules.memberLabel")'
      )
      UserSearchSelector(
        v-else,
        v-model='draft.username',
        :label='$t("aiAssistant.personalRules.memberLabel")',
        outlined,
        @update:display-name='onMemberDisplayName'
      )
      .row.q-col-gutter-md
        .col-6
          BaseInput(
            v-model.number='draft.daily_limit_rub',
            type='number',
            :label='$t("aiAssistant.personalRules.dayLabel")'
          )
        .col-6
          BaseInput(
            v-model.number='draft.monthly_limit_rub',
            type='number',
            :label='$t("aiAssistant.personalRules.monthLabel")'
          )
      .ai-dialog-hint {{ $t('aiAssistant.personalRules.dialogHint') }}
    template(#footer)
      BaseButton(variant='ghost', :disabled='saving', @click='dialogOpen = false') {{ $t('aiAssistant.personalRules.cancel') }}
      BaseButton(
        variant='primary',
        :loading='saving',
        :disabled='!draft.username',
        @click='onConfirmSave'
      ) {{ editingUsername ? $t('aiAssistant.personalRules.saveBtn') : $t('aiAssistant.personalRules.addBtn') }}
</template>

<script setup lang="ts">
import { computed, defineComponent, h, onMounted, reactive, ref } from 'vue';
import { QIcon } from 'quasar';
import { useLiveReload } from 'src/shared/lib/realtime';
import {
  BaseButton,
  BaseDialog,
  BaseInput,
  BaseTable,
  EmptyState,
  type BaseTableColumn,
} from '@coopenomics/ui-kit';
import { UserSearchSelector } from 'src/shared/ui';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useHeaderActions } from 'src/shared/hooks';
import { useConfirm } from 'src/shared/lib/composables';
import { api as accountApi } from 'src/entities/Account/api';
import type { IAccount } from 'src/entities/Account/types';
import { aiAssistantApi } from '../api/aiAssistantApi';
import { t } from '../i18n';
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

const overrideColumns = computed<BaseTableColumn<OverrideTableRow>[]>(() => [
  { key: 'displayName', label: t('aiAssistant.personalRules.colMember'), field: 'displayName', sortable: true },
  { key: 'enabled', label: t('aiAssistant.personalRules.colAccess'), field: 'enabled', nowrap: true },
  { key: 'daily_limit_rub', label: t('aiAssistant.personalRules.colDay'), field: 'daily_limit_rub', numeric: true },
  { key: 'monthly_limit_rub', label: t('aiAssistant.personalRules.colMonth'), field: 'monthly_limit_rub', numeric: true },
  { key: 'actions', label: '', field: 'username', nowrap: true },
]);

const loading = ref(true);
const saving = ref(false);
const dialogOpen = ref(false);
const editingUsername = ref<string | null>(null);
const selectedDisplayName = ref('');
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
    if (fio) return t('aiAssistant.personalRules.iePrefix', { fio });
  }
  if (pa?.organization_data) {
    const org = pa.organization_data.short_name || pa.organization_data.full_name;
    if (org) return org;
  }
  return acc.username;
}

const editingMemberDisplay = computed(() => {
  const username = editingUsername.value;
  if (!username) return '';
  const name = memberNames.value[username];
  return name && name !== username ? `${name} (${username})` : username;
});

function onMemberDisplayName(name: string) {
  selectedDisplayName.value = name;
}

const tableRows = computed<OverrideTableRow[]>(() =>
  overrides.value.map((row) => ({
    ...row,
    displayName: memberNames.value[row.username] || row.username,
  }))
);

function parseNonNegativeNum(v: unknown, fallback = 0): number | null {
  if (v === '' || v === null || v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function openAddDialog() {
  editingUsername.value = null;
  selectedDisplayName.value = '';
  draft.username = '';
  draft.daily_limit_rub = 100;
  draft.monthly_limit_rub = 1000;
  dialogOpen.value = true;
}

function openEditDialog(row: OverrideTableRow) {
  editingUsername.value = row.username;
  selectedDisplayName.value = row.displayName;
  draft.username = row.username;
  draft.daily_limit_rub = row.daily_limit_rub;
  draft.monthly_limit_rub = row.monthly_limit_rub;
  dialogOpen.value = true;
}

const AddRuleHeaderButton = defineComponent({
  name: 'AddRuleHeaderButton',
  setup() {
    return () =>
      h(
        BaseButton,
        { variant: 'primary', size: 'sm', onClick: openAddDialog },
        () => [h(QIcon, { name: 'add', size: '16px' }), h('span', { class: 'q-ml-xs' }, t('aiAssistant.personalRules.addHeaderBtn'))]
      );
  },
});

async function resolveOverrideMemberNames(list: UserOverrideRow[]) {
  const unknown = list.map((u) => u.username).filter((u) => u && !memberNames.value[u]);
  if (unknown.length === 0) return;
  const results = await Promise.allSettled(unknown.map((u) => accountApi.getAccount(u)));
  const next = { ...memberNames.value };
  results.forEach((res) => {
    if (res.status === 'fulfilled' && res.value) {
      next[res.value.username] = formatAccountFio(res.value);
    }
  });
  memberNames.value = next;
}

async function loadConfig() {
  loading.value = true;
  try {
    const data = await aiAssistantApi.getAdminConfig();
    overrides.value = Array.isArray(data.config.user_overrides) ? data.config.user_overrides : [];
    void resolveOverrideMemberNames(overrides.value);
  } catch (err: unknown) {
    FailAlert(err instanceof Error ? err.message : t('aiAssistant.personalRules.loadError'));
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
    FailAlert(err instanceof Error ? err.message : t('aiAssistant.personalRules.saveError'));
    return false;
  } finally {
    saving.value = false;
  }
}

async function onConfirmSave() {
  const username = String(draft.username || '').trim();
  if (!username) return;
  const daily = parseNonNegativeNum(draft.daily_limit_rub, 0);
  const monthly = parseNonNegativeNum(draft.monthly_limit_rub, 0);
  if (daily === null || monthly === null) {
    FailAlert(t('aiAssistant.personalRules.negativeLimit'));
    return;
  }

  const existing = overrides.value.find((u) => u.username === username);
  const item: UserOverrideRow = {
    username,
    enabled: existing ? existing.enabled : true,
    daily_limit_rub: daily,
    monthly_limit_rub: monthly,
  };
  const nextList = existing
    ? overrides.value.map((u) => (u.username === username ? item : u))
    : [...overrides.value, item];
  const successText = editingUsername.value
    ? t('aiAssistant.personalRules.updatedSuccess')
    : t('aiAssistant.personalRules.addedSuccess');
  const ok = await persistOverrides(nextList, successText);
  if (ok) {
    if (selectedDisplayName.value) {
      memberNames.value = { ...memberNames.value, [username]: selectedDisplayName.value };
    }
    dialogOpen.value = false;
  }
}

async function onToggleOverride(username: string, enabled: boolean) {
  const nextList = overrides.value.map((u) => (u.username === username ? { ...u, enabled } : u));
  await persistOverrides(
    nextList,
    enabled ? t('aiAssistant.personalRules.enabledSuccess') : t('aiAssistant.personalRules.disabledSuccess')
  );
}

async function onRemoveOverride(row: OverrideTableRow) {
  if (
    !(await confirm({
      title: t('aiAssistant.personalRules.deleteConfirmTitle'),
      message: t('aiAssistant.personalRules.deleteConfirmBody', { name: row.displayName }),
      confirmLabel: t('aiAssistant.personalRules.deleteConfirmBtn'),
      danger: true,
    }))
  ) {
    return;
  }
  const nextList = overrides.value.filter((u) => u.username !== row.username);
  await persistOverrides(nextList, t('aiAssistant.personalRules.deletedSuccess'));
}

useLiveReload([{ code: 'core', table: 'extensions' }], () => {
  if (!saving.value && !dialogOpen.value) {
    void loadConfig();
  }
});

onMounted(() => {
  registerAction({
    id: 'ai-personal-rules-add',
    component: AddRuleHeaderButton,
    order: 0,
  });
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

.ai-member-name {
  font-weight: 500;
  color: var(--p-ink);
}

.ai-row-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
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
