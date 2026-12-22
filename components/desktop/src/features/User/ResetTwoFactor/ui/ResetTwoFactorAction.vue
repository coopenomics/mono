<template lang="pug">
//- Приложение двойной аутентификации пайщика в реестре: председатель совета
//- снимает его, если пайщик потерял устройство с кодами.
.reset-2fa(v-if='canManage && security')
  //- Название бытовое, а не техническое: председатель видит строку пайщика и
  //- должен понимать, о чём речь, без знания слов «фактор» и «TOTP»
  //- (владелец 04.09.2026).
  .reset-2fa__title.t-sm.t-muted {{ $t('user.resetTwoFactorAction.title') }}
  .reset-2fa__row
    BaseBadge(:variant='security.totp_enrolled ? "pos" : "neutral"')
      | {{ security.totp_enrolled ? $t('user.resetTwoFactorAction.enrolled') : $t('user.resetTwoFactorAction.notEnrolled') }}
    span.t-sm.t-muted(v-if='security.totp_enrolled && !security.totp_enabled')
      | {{ $t('user.resetTwoFactorAction.disabledHint') }}
    BaseButton(
      v-if='security.totp_enrolled',
      variant='secondary',
      size='sm',
      :loading='loading',
      @click='confirmOpen = true'
    )
      template(#icon-left)
        q-icon(name='phonelink_erase', size='16px')
      | {{ $t('user.resetTwoFactorAction.reset') }}

  BaseDialog(v-model='confirmOpen', :title='$t("user.resetTwoFactorAction.confirmTitle")', size='sm')
    .reset-2fa__confirm
      .reset-2fa__confirm-name(v-if='fullName') {{ fullName }}
      .reset-2fa__confirm-hint
        | {{ $t('user.resetTwoFactorAction.confirmLine1') }}
        | {{ $t('user.resetTwoFactorAction.confirmLine2') }}
        | {{ $t('user.resetTwoFactorAction.confirmLine3') }}
        | {{ $t('user.resetTwoFactorAction.confirmLine4') }}
      .reset-2fa__confirm-hint
        | {{ $t('user.resetTwoFactorAction.confirmLine5') }}
        | {{ $t('user.resetTwoFactorAction.confirmLine6') }}
      .reset-2fa__confirm-actions
        BaseButton(variant='ghost', :disabled='loading', @click='confirmOpen = false') {{ $t('common.action.cancel') }}
        BaseButton(variant='danger', :loading='loading', @click='onReset') {{ $t('user.resetTwoFactorAction.reset') }}
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { BaseBadge, BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { useSessionStore } from 'src/entities/Session';
import { getName } from 'src/shared/lib/utils';
import type { IAccount } from 'src/entities/Account/types';
import { useResetTwoFactor } from '../model';

const props = defineProps<{
  participant: IAccount;
}>();

const session = useSessionStore();
const { loading, security, load, reset } = useResetTwoFactor();
const confirmOpen = ref(false);

// Снимать второй фактор вправе только председатель совета; полномочия повторно
// проверяет сервер, здесь — только видимость блока.
const canManage = computed(() => session.isChairman);

const fullName = computed(() => getName(props.participant));

// realtime: нет источника — состояние второго фактора хранит провайдер входа, в ленте его нет; сброс делает только это действие и перечитывает сам.
onMounted(() => {
  if (canManage.value) void load(props.participant.username);
});

// Строку реестра переиспользуют под разных пайщиков — состояние обязано ехать
// за участником, иначе председатель увидит чужой статус.
watch(
  () => props.participant.username,
  (username) => {
    if (canManage.value && username) void load(username);
  },
);

async function onReset(): Promise<void> {
  await reset(props.participant.username);
  confirmOpen.value = false;
}
</script>

<style scoped>
.reset-2fa {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
  /* Блок стоит между верификацией личности и карточкой личных данных: без
     нижнего отступа бейдж прилипал к полю «Email» соседней карточки. */
  margin-bottom: var(--p-4, 16px);
}
.reset-2fa__row {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  flex-wrap: wrap;
}
.reset-2fa__confirm {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
}
.reset-2fa__confirm-name {
  font-size: var(--p-fs-h3);
  line-height: var(--p-lh-h3);
  font-weight: 600;
  color: var(--p-ink);
}
.reset-2fa__confirm-hint {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  color: var(--p-ink-2);
}
.reset-2fa__confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2, 8px);
}
</style>
