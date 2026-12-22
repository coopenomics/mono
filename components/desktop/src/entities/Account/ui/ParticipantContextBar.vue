<template lang="pug">
.participant-context-bar(v-if='username')
  .participant-context-bar__left
    BackLink(v-if='backLabel', :label='backLabel', @click='goBack')
    span.participant-context-bar__sep(v-if='backLabel') ·
    span.participant-context-bar__caption(v-else) {{ $t('participants.contextBar.filteredByLabel') }}
    span.participant-context-bar__name {{ displayName }}
    AccountBadge(:account-name='username', size='sm')
  BaseButton.participant-context-bar__clear(
    v-if='showReset',
    variant='ghost',
    size='sm',
    @click='emit("clear")'
  )
    template(#icon-left)
      q-icon(name='close', size='16px')
    | {{ $t('participants.contextBar.showAllLabel') }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { BaseButton } from '@coopenomics/ui-kit';
import { AccountBadge, BackLink } from 'src/shared/ui/domain';
import { useAccountStore } from '../model';
import { getName } from 'src/shared/lib/utils';
import { t } from 'src/shared/i18n';

/**
 * Контекстная строка фильтрации реестра (документы, платежи, кошельки,
 * операции, процессы) по конкретному пайщику с быстрым возвратом в реестр
 * или карточку пайщика.
 */
const props = withDefaults(
  defineProps<{
    username: string;
    /** Откуда выполнен переход (`participants` | `participant-details`). */
    from?: string;
    /** Показывать кнопку сброса фильтра «Показать всех». */
    showReset?: boolean;
  }>(),
  { from: undefined, showReset: true },
);

const emit = defineEmits<{
  (e: 'clear'): void;
}>();

const route = useRoute();
const router = useRouter();
const accountStore = useAccountStore();

const resolvedName = ref('');

const displayName = computed(() => resolvedName.value || props.username);

const backLabel = computed(() => {
  if (props.from === 'participant-details') return t('participants.contextBar.backToParticipant');
  if (props.from === 'participants') return t('participants.contextBar.backToRegistry');
  return '';
});

watch(
  () => props.username,
  async (username) => {
    resolvedName.value = '';
    if (!username) return;
    const cached = accountStore.accounts.items.find((a) => a.username === username);
    if (cached) {
      resolvedName.value = getName(cached) || username;
      return;
    }
    try {
      const account = await accountStore.fetchAccount(username);
      if (account && props.username === username) {
        resolvedName.value = getName(account) || username;
      }
    } catch {
      // Имя — украшение строки контекста; при сбое остаётся имя аккаунта.
    }
  },
  { immediate: true },
);

const goBack = (): void => {
  const coopname = route.params.coopname;
  if (props.from === 'participant-details') {
    void router.push({
      name: 'participant-details',
      params: { coopname, username: props.username },
    });
    return;
  }
  void router.push({
    name: 'participants',
    params: { coopname },
    query: { participant: props.username },
  });
};
</script>

<style lang="scss" scoped>
.participant-context-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-2) var(--p-3);
  padding: var(--p-2) var(--p-3);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
}

.participant-context-bar__left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
  min-width: 0;
}

.participant-context-bar__sep,
.participant-context-bar__caption {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.participant-context-bar__name {
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink);
}

.participant-context-bar__clear {
  margin-left: auto;
}
</style>
