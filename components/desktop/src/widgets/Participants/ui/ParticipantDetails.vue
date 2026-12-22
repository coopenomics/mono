<template lang="pug">
.participant-details
  //- Шапка внутри дровера: аккаунт, тип, статусы (без серых плашек и дубля ФИО).
  .participant-details__hero(v-if='inDrawer')
    .participant-details__meta
      AccountBadge(:account-name='participant.username', size='sm')
      span.participant-details__dot(v-if='typeLabel') ·
      span(v-if='typeLabel') {{ typeLabel }}
    .participant-details__badges
      BaseBadge(:variant='statusBadge.variant') {{ statusBadge.label }}
      BaseBadge(:variant='verificationBadge.variant') {{ verificationBadge.label }}

  //- Вкладки раздела: «Обзор» — сводка и быстрые переходы, «Анкета» — правка,
  //- «Вступление» — программа и сопроводительное письмо (только когда есть данные).
  PageTabs.participant-details__tabs(
    :tabs='sectionTabs',
    :active-key='activeTab',
    @select='(tab) => (activeTab = tab.key)'
  )

  //- ─── Вкладка «Обзор» ──────────────────────────────────────────────────────
  .participant-details__body(v-show='activeTab === "overview"')
    //- 1. Быстрые переходы к связанным реестрам ядра по этому пайщику.
    section.participant-details__section(v-if='quickLinks.length')
      h4.participant-details__section-title {{ $t('participants.participantDetails.sectionsTitle') }}
      .participant-details__links
        BaseButton(
          v-for='link in quickLinks',
          :key='link.key',
          variant='secondary',
          size='sm',
          @click='link.action'
        )
          template(#icon-left)
            q-icon(:name='link.icon', size='16px')
          | {{ link.label }}

    //- 2. Основные сведения (контакты и даты участия).
    section.participant-details__section
      h4.participant-details__section-title {{ $t('participants.participantDetails.summarySection') }}
      .participant-details__rows
        DataRow(
          v-if='email',
          label='Email',
          :value='email',
          align='spread',
          copyable
        )
        DataRow(
          v-if='phone',
          :label='$t("participants.participantDetails.phoneLabel")',
          :value='phone',
          align='spread',
          copyable
        )
        DataRow(
          v-if='address',
          :label='$t("participants.participantDetails.addressLabel")',
          :value='address',
          align='vertical'
        )
        DataRow(
          v-if='branchLabel',
          :label='$t("participants.participantDetails.branchLabel")',
          :value='branchLabel',
          align='spread'
        )
        DataRow(
          v-if='joinedDateTime',
          :label='$t("participants.participantDetails.joinedAtLabel")',
          :value='joinedDateTime',
          align='spread'
        )
        DataRow(
          v-if='addedDateTime',
          :label='$t("participants.participantDetails.addedAtLabel")',
          :value='addedDateTime',
          align='spread'
        )

    //- 3. Верификация личности.
    section.participant-details__section
      h4.participant-details__section-title {{ $t('participants.participantDetails.verificationTitle') }}
      template(v-if='currentLevel')
        .participant-details__verification-row
          span.participant-details__verification-label {{ currentLevel.label }}
          span.t-sm.t-muted(v-if='currentLevel.hint') {{ currentLevel.hint }}
        .participant-details__verification-step(
          v-for='level in passedLevels',
          :key='level.type'
        ) {{ level.label }}{{ level.hint ? ` — ${level.hint}` : '' }}
      .t-sm.t-muted(v-else) {{ $t('participants.participantDetails.verificationHint') }}
      VerifyIdentityActions(
        :participant='participant',
        @changed='emit("verification-changed")'
      )

    //- 4. Двойная аутентификация (только председатель).
    ResetTwoFactorAction.participant-details__section(:participant='participant')

  //- ─── Вкладка «Анкета» ─────────────────────────────────────────────────────
  .participant-details__body(v-show='activeTab === "profile"')
    EditableIndividualCard(
      v-if='individualParticipantData',
      :key='participant.username',
      :participantData='individualParticipantData',
      :readonly='!canEdit',
      @update='onUpdate'
    )
    EditableEntrepreneurCard(
      v-if='entrepreneurParticipantData',
      :key='participant.username',
      :participantData='entrepreneurParticipantData',
      :readonly='!canEdit',
      @update='onUpdate'
    )
    EditableOrganizationCard(
      v-if='organizationParticipantData',
      :key='participant.username',
      :participantData='organizationParticipantData',
      :readonly='!canEdit',
      @update='onUpdate'
    )

  //- ─── Вкладка «Вступление» (монтируется скрыто, чтобы узнать наличие данных) ─
  .participant-details__body(v-show='activeTab === "intake"')
    CandidateIntakeAnswers(
      :username='participant.username',
      with-program,
      hide-title,
      quiet,
      @availability='onIntakeAvailability'
    )
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { BaseBadge, BaseButton, DataRow, PageTabs } from '@coopenomics/ui-kit';
import type { BaseBadgeVariant, PageTab } from '@coopenomics/ui-kit';
import { AccountBadge } from 'src/shared/ui/domain';
import { useDesktopStore } from 'src/entities/Desktop';
import { getAccountStatusBadge } from 'src/entities/Account';
import {
  highestVerificationLevel,
  participantVerificationView,
  verificationBadgeVariant,
  type VerificationNaming,
} from 'src/shared/lib/verification';
import { VerifyIdentityActions } from 'src/features/User/VerifyIdentity';
import { ResetTwoFactorAction } from 'src/features/User/ResetTwoFactor';
import { CandidateIntakeAnswers } from 'src/entities/Registration';
import { EditableEntrepreneurCard } from 'src/shared/ui/EditableEntrepreneurCard';
import { EditableIndividualCard } from 'src/shared/ui/EditableIndividualCard';
import { EditableOrganizationCard } from 'src/shared/ui/EditableOrganizationCard';
import {
  formatAccountDateTime,
  getAccountAddedRaw,
  getAccountAddress,
  getAccountEmail,
  getAccountJoinedRaw,
  getAccountPhone,
  getAccountTypeLabel,
} from 'src/shared/lib/utils';
import {
  AccountTypes,
  type IAccount,
  type IIndividualData,
  type IOrganizationData,
  type IEntrepreneurData,
} from 'src/entities/Account/types';
import { t } from 'src/shared/i18n';

const props = withDefaults(
  defineProps<{
    participant: IAccount;
    /** Как называть верификатора и участок в подписи уровня. */
    naming?: VerificationNaming;
    /** Внутри правого дровера — рисуем компактную шапку со статусами. */
    inDrawer?: boolean;
  }>(),
  { naming: undefined, inDrawer: false },
);

const emit = defineEmits<{
  (e: 'update', newData: IIndividualData | IOrganizationData | IEntrepreneurData): void;
  (e: 'verification-changed'): void;
}>();

const route = useRoute();
const router = useRouter();
const desktop = useDesktopStore();

const canEdit = computed(() => desktop.hasGrant('soviet', 'Account:update'));

const activeTab = ref('overview');
const hasIntake = ref(false);

// При смене пайщика возвращаемся на «Обзор» и сбрасываем признак анкеты вступления.
watch(
  () => props.participant.username,
  () => {
    activeTab.value = 'overview';
    hasIntake.value = false;
  },
);

const onIntakeAvailability = (available: boolean): void => {
  hasIntake.value = available;
  if (!available && activeTab.value === 'intake') {
    activeTab.value = 'overview';
  }
};

const sectionTabs = computed<PageTab[]>(() => [
  { key: 'overview', label: t('participants.participantDetails.overviewTab') },
  { key: 'profile', label: t('participants.participantDetails.profileTab') },
  ...(hasIntake.value
    ? [{ key: 'intake', label: t('participants.participantDetails.intakeTab') }]
    : []),
]);

const statusBadge = computed(() => getAccountStatusBadge(props.participant));
const typeLabel = computed(() => getAccountTypeLabel(props.participant));
const email = computed(() => getAccountEmail(props.participant));
const phone = computed(() => getAccountPhone(props.participant));
const address = computed(() => getAccountAddress(props.participant));
const joinedDateTime = computed(() => formatAccountDateTime(getAccountJoinedRaw(props.participant)));
const addedDateTime = computed(() => formatAccountDateTime(getAccountAddedRaw(props.participant)));

const branchLabel = computed(() => {
  const braname = props.participant.participant_account?.braname;
  if (!braname) return '';
  return props.naming?.branchName?.(braname) || braname;
});

const verificationLevels = computed(() => participantVerificationView(props.participant, props.naming));
const currentLevel = computed(() => highestVerificationLevel(verificationLevels.value));
const passedLevels = computed(() =>
  verificationLevels.value.filter((level) => level.type !== currentLevel.value?.type),
);

const verificationBadge = computed<{ variant: BaseBadgeVariant; label: string }>(() => {
  if (!currentLevel.value) {
    return { variant: 'neutral', label: t('participants.participantDetails.notVerified') };
  }
  return {
    variant: verificationBadgeVariant(currentLevel.value.type),
    label: currentLevel.value.short,
  };
});

// ─── Быстрые переходы в связанные реестры ядра по пайщику ────────────────────
const returnOrigin = computed(() =>
  route.name === 'participant-details' ? 'participant-details' : 'participants',
);

interface QuickLink {
  key: string;
  label: string;
  icon: string;
  action: () => void;
}

const quickLinks = computed<QuickLink[]>(() => {
  const coopname = route.params.coopname;
  const username = props.participant.username;
  const from = returnOrigin.value;
  const links: QuickLink[] = [];

  if (desktop.hasGrant('soviet', 'Document:read:all')) {
    links.push({
      key: 'documents',
      label: t('participants.participantDetails.linkDocuments'),
      icon: 'description',
      action: () =>
        void router.push({
          name: 'documents',
          params: { coopname },
          query: { username, from },
        }),
    });
  }

  if (desktop.hasGrant('cashier', 'Payment:read:all')) {
    links.push({
      key: 'payments',
      label: t('participants.participantDetails.linkPayments'),
      icon: 'receipt_long',
      action: () =>
        void router.push({
          name: 'cashier-payments',
          params: { coopname, username },
          query: { from },
        }),
    });
  }

  if (desktop.hasGrant('reports', 'Registry:read')) {
    links.push({
      key: 'wallets',
      label: t('participants.participantDetails.linkWallets'),
      icon: 'account_balance_wallet',
      action: () =>
        void router.push({
          name: 'reports-wallets-participants',
          params: { coopname },
          query: { username, from },
        }),
    });
    links.push({
      key: 'operations',
      label: t('participants.participantDetails.linkOperations'),
      icon: 'swap_horiz',
      action: () =>
        void router.push({
          name: 'reports-operations',
          params: { coopname },
          query: { username, from },
        }),
    });
    links.push({
      key: 'processes',
      label: t('participants.participantDetails.linkProcesses'),
      icon: 'account_tree',
      action: () =>
        void router.push({
          name: 'reports-processes',
          params: { coopname },
          query: { username, from },
        }),
    });
  }

  return links;
});

const individualParticipantData = computed((): IIndividualData | null => {
  const pa = props.participant.private_account;
  if (pa?.type !== AccountTypes.individual) return null;
  return pa.individual_data ?? null;
});

const entrepreneurParticipantData = computed((): IEntrepreneurData | null => {
  const pa = props.participant.private_account;
  if (pa?.type !== AccountTypes.entrepreneur) return null;
  return pa.entrepreneur_data ?? null;
});

const organizationParticipantData = computed((): IOrganizationData | null => {
  const pa = props.participant.private_account;
  if (pa?.type !== AccountTypes.organization) return null;
  return pa.organization_data ?? null;
});

const onUpdate = (newData: IIndividualData | IOrganizationData | IEntrepreneurData) => {
  emit('update', newData);
};
</script>

<style lang="scss" scoped>
.participant-details {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.participant-details__hero {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.participant-details__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.participant-details__dot {
  color: var(--p-ink-3);
}

.participant-details__badges {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.participant-details__tabs {
  margin-top: calc(-1 * var(--p-1));
  padding: 0;
  background: transparent;
}

.participant-details__body {
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}

.participant-details__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
  margin-bottom: 0;

  &:last-child {
    padding-bottom: 0;
    border-bottom: none;
  }
}

.participant-details__section-title {
  margin: 0;
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink-2);
}

.participant-details__links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.participant-details__rows {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.participant-details__verification-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.participant-details__verification-label {
  font-size: var(--p-fs-body);
  color: var(--p-ink);
}

.participant-details__verification-step {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  color: var(--p-ink-3);
}
</style>
