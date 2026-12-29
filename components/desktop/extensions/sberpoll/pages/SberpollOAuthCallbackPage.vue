<template lang="pug">
q-page.sberpoll-callback-page
  BaseCard.sberpoll-callback-card
    .sberpoll-callback-card__title {{ $t('sberpoll.oauthCallback.title') }}

    .sberpoll-callback-card__loading(v-if='processing')
      q-spinner(size='28px', color='primary')
      span {{ $t('sberpoll.oauthCallback.processing') }}

    BaseBanner(v-else-if='errorText', variant='neg')
      | {{ errorText }}

    .sberpoll-callback-card__actions(v-if='!processing')
      BaseButton(variant='primary', @click='goToSettings')
        | {{ $t('sberpoll.oauthCallback.backToSettings') }}
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { BaseBanner, BaseButton, BaseCard } from '@coopenomics/ui-kit';
import { extractGraphQLErrorMessages, SuccessAlert } from 'src/shared/api';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { useSystemStore } from 'src/entities/System/model';
import { sberpollApi } from '../api/sberpollApi';
import { buildSberpollRedirectUri } from '../model/redirectUri';
import { t } from '../i18n';

const route = useRoute();
const router = useRouter();
const desktopStore = useDesktopStore();
const systemStore = useSystemStore();

const processing = ref(true);
const errorText = ref('');

function currentCoopname(): string {
  return String(route.params.coopname || systemStore.info?.coopname || '');
}

function goToSettings(): void {
  const coopname = currentCoopname();
  void router.replace(coopname ? { name: 'sberpoll-settings', params: { coopname } } : { name: 'sberpoll-settings' });
}

function readQueryParam(name: string): string {
  const val = route.query[name];
  return typeof val === 'string' ? val.trim() : '';
}

function parseCallbackParams(): { code: string; oauthState: string } | { error: string } {
  const bankError = readQueryParam('error');
  if (bankError) {
    const detail = readQueryParam('error_description') || bankError;
    return { error: t('sberpoll.oauthCallback.bankError', { detail }) };
  }
  const code = readQueryParam('code');
  const oauthState = readQueryParam('state');
  if (!code || !oauthState) {
    return { error: t('sberpoll.oauthCallback.missingParams') };
  }
  return { code, oauthState };
}

async function finishOAuthExchange(): Promise<void> {
  const parsed = parseCallbackParams();
  if ('error' in parsed) {
    errorText.value = parsed.error;
    processing.value = false;
    return;
  }

  try {
    const redirectUri = buildSberpollRedirectUri(currentCoopname());
    await sberpollApi.completeOAuth({ code: parsed.code, oauthState: parsed.oauthState, redirectUri });
  } catch (err: unknown) {
    errorText.value = extractGraphQLErrorMessages(err);
    processing.value = false;
    return;
  }

  // Токены уже сохранены; сбой обновления грантов не отменяет успешную авторизацию.
  await desktopStore.loadDesktop().catch(() => undefined);
  SuccessAlert(t('sberpoll.oauthCallback.success'));
  goToSettings();
}

onMounted(() => {
  void finishOAuthExchange();
});
</script>

<style scoped lang="scss">
.sberpoll-callback-page {
  background: var(--p-canvas);
  padding: var(--p-6);
  display: flex;
  justify-content: center;
  align-items: flex-start;
}

.sberpoll-callback-card {
  width: 100%;
  max-width: 560px;
  padding: var(--p-5);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.sberpoll-callback-card__title {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
}

.sberpoll-callback-card__loading {
  display: flex;
  align-items: center;
  gap: var(--p-3);
  color: var(--p-ink-2);
  font-size: var(--p-fs-body);
}

.sberpoll-callback-card__actions {
  display: flex;
  justify-content: flex-end;
}
</style>
