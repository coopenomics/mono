<template lang="pug">
//- Управление верификацией личности из реестра пайщиков: председатель совета
//- подтверждает личность по паспорту и может отозвать подтверждение.
.verify-identity(v-if='canManage')
  BaseButton(
    v-if='!isVerified',
    variant='primary',
    size='sm',
    :loading='loading',
    @click='confirmOpen = true'
  )
    template(#icon-left)
      q-icon(name='how_to_reg', size='16px')
    | {{ $t('user.verifyIdentityActions.verify') }}
  BaseButton(
    v-else,
    variant='secondary',
    size='sm',
    :loading='loading',
    @click='revokeOpen = true'
  )
    template(#icon-left)
      q-icon(name='person_off', size='16px')
    | {{ $t('user.verifyIdentityActions.revoke') }}

  VerifyIdentityDialog(
    v-model='confirmOpen',
    :username='participant.username',
    :full-name='fullName',
    @verified='emit("changed")'
  )

  BaseDialog(v-model='revokeOpen', :title='$t("user.verifyIdentityActions.confirmTitle")', size='sm')
    .verify-identity__revoke
      .verify-identity__revoke-name(v-if='fullName') {{ fullName }}
      .verify-identity__revoke-hint
        | {{ $t('user.verifyIdentityActions.confirmLine1') }}
        | {{ $t('user.verifyIdentityActions.confirmLine2') }}
        | {{ $t('user.verifyIdentityActions.confirmLine3') }}
      .verify-identity__revoke-actions
        BaseButton(variant='ghost', :disabled='loading', @click='revokeOpen = false') {{ $t('common.action.cancel') }}
        BaseButton(variant='danger', :loading='loading', @click='onUnverify') {{ $t('user.verifyIdentityActions.confirmRevoke') }}
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { useSessionStore } from 'src/entities/Session';
import { getName } from 'src/shared/lib/utils';
import { participantVerificationView } from 'src/shared/lib/verification';
import type { IAccount } from 'src/entities/Account/types';
import { useVerifyIdentity } from '../model';
import VerifyIdentityDialog from './VerifyIdentityDialog.vue';

const props = defineProps<{
  participant: IAccount;
}>();

const emit = defineEmits<{
  (e: 'changed'): void;
}>();

const session = useSessionStore();
const { unverify, loading } = useVerifyIdentity();
const confirmOpen = ref(false);
const revokeOpen = ref(false);

// Верифицировать и отзывать вправе председатель совета; полномочия повторно
// проверяет сервер, здесь — только видимость кнопок.
const canManage = computed(() => session.isChairman);

const fullName = computed(() => getName(props.participant));

const isVerified = computed(() =>
  participantVerificationView(props.participant).some((level) => level.type === 'passport_onsite'),
);

const onUnverify = async () => {
  if (await unverify(props.participant.username)) {
    revokeOpen.value = false;
    emit('changed');
  }
};
</script>

<style scoped lang="scss">
.verify-identity {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
}

.verify-identity__revoke {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
}

.verify-identity__revoke-name {
  font-size: var(--p-fs-h3);
  line-height: var(--p-lh-h3);
  font-weight: 600;
  color: var(--p-ink);
}

.verify-identity__revoke-hint {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  color: var(--p-ink-2);
}

.verify-identity__revoke-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2, 8px);
}
</style>
