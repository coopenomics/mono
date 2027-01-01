<template lang="pug">
.participant-card(@click='emit("open")')
  .participant-card__row
    .participant-card__person
      Avatar(
        :name='fullName',
        :src='participant.avatar_url ?? undefined',
        size='sm'
      )
      span.participant-card__name {{ fullName }}
    BaseBadge(:variant='statusBadge.variant') {{ statusBadge.label }}

  .participant-card__row.participant-card__row--id
    .participant-card__id
      span.participant-card__username {{ participant.username }}
      span.participant-card__email(v-if='email') · {{ email }}
    BaseBadge(:variant='verification.variant') {{ verification.short }}

  .participant-card__address(v-if='address || phone')
    span.participant-card__address-text(v-if='address') {{ address }}
    span.participant-card__phone(v-if='phone') {{ phone }}

  .participant-card__row.participant-card__row--meta
    span {{ dateLine }}
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Avatar, BaseBadge } from '@coopenomics/ui-kit';
import type { BaseBadgeVariant } from '@coopenomics/ui-kit';
import {
  formatAccountDay,
  getAccountAddedRaw,
  getAccountAddress,
  getAccountEmail,
  getAccountJoinedRaw,
  getAccountPhone,
  getName,
} from 'src/shared/lib/utils';
import { getAccountStatusBadge } from 'src/entities/Account';
import type { IAccount } from 'src/entities/Account/types';
import {
  highestVerificationLevel,
  participantVerificationView,
  verificationBadgeVariant,
  type VerificationNaming,
} from 'src/shared/lib/verification';
import { t } from 'src/shared/i18n';

const props = defineProps<{
  participant: IAccount;
  naming?: VerificationNaming;
}>();

const emit = defineEmits<{
  open: [];
}>();

const fullName = computed(() => getName(props.participant) || props.participant.username);
const email = computed(() => getAccountEmail(props.participant));
const address = computed(() => getAccountAddress(props.participant));
const phone = computed(() => getAccountPhone(props.participant));
const statusBadge = computed(() => getAccountStatusBadge(props.participant));

const verification = computed<{ variant: BaseBadgeVariant; short: string }>(() => {
  const level = highestVerificationLevel(participantVerificationView(props.participant, props.naming));
  if (!level) {
    return { variant: 'neutral', short: t('participants.participantsTable.notVerified') };
  }
  return { variant: verificationBadgeVariant(level.type), short: level.short };
});

const dateLine = computed(() => {
  const joined = formatAccountDay(getAccountJoinedRaw(props.participant));
  const added = formatAccountDay(getAccountAddedRaw(props.participant));
  if (joined) {
    return t('participants.participantCard.joinedDate', { date: joined });
  }
  if (added) {
    return t('participants.participantCard.addedDate', { date: added });
  }
  return t('participants.participantCard.dateMissing');
});
</script>

<style lang="scss" scoped>
.participant-card {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md);
  box-shadow: var(--p-shadow-card);
  padding: var(--p-3) var(--p-4);
  cursor: pointer;
  transition: background var(--p-dur-fast, 120ms) var(--p-ease-standard);

  &:active {
    background: var(--p-surface-2);
  }
}

.participant-card__person {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  flex: 1 1 auto;
  min-width: 0;
}

.participant-card__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
}

.participant-card__row--id {
  align-items: center;
}

.participant-card__name {
  font-weight: 600;
  color: var(--p-ink);
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.participant-card__id {
  display: flex;
  align-items: baseline;
  gap: var(--p-1);
  flex: 1 1 auto;
  min-width: 0;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.participant-card__username {
  font-family: var(--p-mono);
  font-size: var(--p-fs-meta);
  flex-shrink: 0;
}

.participant-card__email {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.participant-card__address {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.participant-card__address-text {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.participant-card__phone {
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}

.participant-card__row--meta {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}
</style>
