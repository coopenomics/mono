<template lang="pug">
q-page.participant-page
  .participant-page__content
    BackLink.q-mb-md(:label='$t("participants.participantDetailsPage.backLabel")', @click='goBack')

    template(v-if='loading')
      q-skeleton.q-mb-md(type='rect', height='96px')
      q-skeleton(type='rect', height='320px')

    template(v-else-if='participant')
      IdentityPanel.q-mb-md(:identity='identity')
        template(#actions)
          BaseBadge(:variant='status.variant') {{ status.label }}

      ParticipantDetails(
        :key='participant.username',
        :participant='participant',
        :naming='naming',
        hoist-tabs,
        @update='() => load(true)',
        @verification-changed='() => load(true)'
      )

    EmptyState(
      v-else,
      :title='$t("participants.participantDetailsPage.notFoundTitle")',
      :body='$t("participants.participantDetailsPage.notFoundBody")'
    )
      template(#icon)
        q-icon(name='person_off', size='48px')
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAccountStore, getAccountStatusBadge } from 'src/entities/Account';
import type { IAccount } from 'src/entities/Account/types';
import { useDesktopStore } from 'src/entities/Desktop';
import { ParticipantDetails, PARTICIPANT_LIVE_TABLES, useVerificationNaming } from 'src/widgets/Participants';
import { BaseBadge, EmptyState } from '@coopenomics/ui-kit';
import { BackLink, IdentityPanel, type Identity } from 'src/shared/ui/domain';
import { FailAlert } from 'src/shared/api';
import { getName } from 'src/shared/lib/utils';
import { useLiveReload } from 'src/shared/lib/realtime';
import { t } from 'src/shared/i18n';

const route = useRoute();
const router = useRouter();
const accountStore = useAccountStore();
const desktopStore = useDesktopStore();

const username = computed(() => String(route.params.username ?? ''));
const participant = ref<IAccount | null>(null);
const loading = ref(true);

const naming = useVerificationNaming(() => (participant.value ? [participant.value] : []));

const identity = computed<Identity>(() => ({
  fullName: participant.value ? getName(participant.value) || participant.value.username : '',
  accountName: participant.value?.username,
  email: participant.value?.provider_account?.email || undefined,
  avatar: participant.value?.avatar_url ?? undefined,
}));

const status = computed(() =>
  participant.value
    ? getAccountStatusBadge(participant.value)
    : { label: '', variant: 'neutral' as const },
);

const load = async (silent = false): Promise<void> => {
  if (!username.value) return;
  if (!silent) loading.value = true;
  try {
    participant.value = (await accountStore.fetchAccount(username.value)) ?? null;
  } catch (e: unknown) {
    if (!silent) FailAlert(e);
  } finally {
    loading.value = false;
  }
};

const goBack = (): void => {
  void router.push({ name: 'participants', params: { coopname: route.params.coopname } });
};

useLiveReload(PARTICIPANT_LIVE_TABLES, () => load(true));

watch(username, () => load(), { immediate: true });

watch(
  () => (participant.value ? identity.value.fullName : t('participants.participantDetailsPage.defaultTitle')),
  (title) => desktopStore.setPageTitleOverride(title),
  { immediate: true },
);

onUnmounted(() => desktopStore.clearPageTitleOverride());
</script>

<style lang="scss" scoped>
.participant-page {
  padding: var(--p-6);
}

.participant-page__content {
  max-width: 880px;
}

@media (max-width: 768px) {
  .participant-page {
    padding: var(--p-4);
  }
}
</style>
