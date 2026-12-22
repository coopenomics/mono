<template lang="pug">
//- Приложение двойной аутентификации пайщика: председатель совета снимает его,
//- если пайщик потерял устройство с кодами.
.security-card(v-if='canManage && security')
  .security-card__row
    q-icon.security-card__icon(
      :name='security.totp_enrolled && security.totp_enabled ? "verified_user" : "shield"',
      :class='{ "security-card__icon--active": security.totp_enrolled && security.totp_enabled }',
      size='20px'
    )
    .security-card__info
      .security-card__title {{ $t('user.resetTwoFactorAction.title') }}
      .security-card__desc {{ description }}
    .security-card__right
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
      span.security-card__state(v-else) {{ $t('user.resetTwoFactorAction.notEnrolled') }}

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
import { BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { useSessionStore } from 'src/entities/Session';
import { getName } from 'src/shared/lib/utils';
import type { IAccount } from 'src/entities/Account/types';
import { useResetTwoFactor } from '../model';
import { t } from 'src/shared/i18n';

const props = defineProps<{
  participant: IAccount;
}>();

const session = useSessionStore();
const { loading, security, load, reset } = useResetTwoFactor();
const confirmOpen = ref(false);

const canManage = computed(() => session.isChairman);
const fullName = computed(() => getName(props.participant));

const description = computed(() => {
  if (!security.value?.totp_enrolled) return t('user.resetTwoFactorAction.notEnrolledDesc');
  if (!security.value.totp_enabled) return t('user.resetTwoFactorAction.disabledHint');
  return t('user.resetTwoFactorAction.enrolledDesc');
});

// realtime: нет источника — состояние второго фактора хранит провайдер входа, в ленте его нет; сброс делает только это действие и перечитывает сам.
onMounted(() => {
  if (canManage.value) void load(props.participant.username);
});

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

<style scoped lang="scss">
.security-card {
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  background: var(--p-surface);
  padding: var(--p-4);
}

.security-card__row {
  display: flex;
  align-items: center;
  gap: var(--p-3);
}

.security-card__icon {
  flex-shrink: 0;
  color: var(--p-ink-3);

  &--active {
    color: var(--p-pos);
  }
}

.security-card__info {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.security-card__title {
  font-size: var(--p-fs-body);
  font-weight: 500;
  color: var(--p-ink);
}

.security-card__desc {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.security-card__right {
  flex-shrink: 0;
}

.security-card__state {
  font-size: var(--p-fs-meta);
  font-weight: 500;
  color: var(--p-ink-3);
  white-space: nowrap;
}

.reset-2fa__confirm {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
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
  gap: var(--p-2);
}

@media (max-width: 520px) {
  .security-card__row {
    flex-wrap: wrap;
  }

  .security-card__right {
    width: 100%;
    display: flex;
    justify-content: flex-end;
  }
}
</style>
