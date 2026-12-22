<template lang="pug">
.participant-details(:class='{ "participant-details--drawer": inDrawer }')
  //- Единая полоса навигации по пайщику: локальные разделы (Обзор, Анкета,
  //- Верификация, Вступление) и переходы в связанные реестры ядра
  //- (Документы, Платежи, Кошельки, Операции, Процессы).
  //- В дровере (inDrawer + flush) стоит вплотную под шапкой от края до края;
  //- на отдельной странице поднимается под топбар через hoist.
  PageTabs(
    :tabs='allTabs',
    :active-key='activeTab',
    :hoist='hoistTabs',
    @select='onTabSelect'
  )

  //- ─── Раздел «Обзор» ───────────────────────────────────────────────────────
  .participant-details__body(v-show='activeTab === "overview"')
    //- Компактная идентификация внутри дровера (на отдельной странице её рисует IdentityPanel).
    .participant-details__hero(v-if='inDrawer')
      .participant-details__meta
        AccountBadge(:account-name='participant.username', size='sm')
        span.participant-details__dot(v-if='typeLabel') ·
        span(v-if='typeLabel') {{ typeLabel }}
      .participant-details__badges
        BaseBadge(:variant='statusBadge.variant') {{ statusBadge.label }}
        BaseBadge(:variant='verificationBadge.variant') {{ verificationBadge.label }}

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

  //- ─── Раздел «Анкета» ──────────────────────────────────────────────────────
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

  //- ─── Раздел «Верификация» ─────────────────────────────────────────────────
  .participant-details__body(v-show='activeTab === "verification"')
    section.participant-details__section
      h4.participant-details__section-title {{ $t('participants.participantDetails.verificationTitle') }}
      .participant-details__verification-head
        BaseBadge(:variant='verificationBadge.variant') {{ verificationBadge.label }}
        span.participant-details__verification-label(v-if='currentLevel') {{ currentLevel.label }}
        span.t-sm.t-muted(v-if='currentLevel?.hint') {{ currentLevel.hint }}
      .t-sm.t-muted(v-if='!currentLevel') {{ $t('participants.participantDetails.verificationHint') }}
      .participant-details__verification-step(
        v-for='level in passedLevels',
        :key='level.type'
      ) {{ level.label }}{{ level.hint ? ` — ${level.hint}` : '' }}
      VerifyIdentityActions(
        :participant='participant',
        @changed='emit("verification-changed")'
      )

    ResetTwoFactorAction.participant-details__section(:participant='participant')

  //- ─── Раздел «Вступление» (монтируется скрыто, чтобы узнать наличие данных) ─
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
import { BaseBadge, DataRow, PageTabs } from '@coopenomics/ui-kit';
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
    /** Внутри правого дровера с `flush` — полоса разделов от края до края. */
    inDrawer?: boolean;
    /** Поднять полосу разделов под топбар страницы (используется на ParticipantDetailsPage). */
    hoistTabs?: boolean;
  }>(),
  { naming: undefined, inDrawer: false, hoistTabs: false },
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

// ─── Внешние переходы в связанные реестры ядра в той же полосе PageTabs ──────
interface QuickLinkSpec {
  key: string;
  workspace: string;
  grant: string;
  labelKey: 'linkDocuments' | 'linkPayments' | 'linkWallets' | 'linkOperations' | 'linkProcesses';
  icon: string;
  routeName: string;
  usernameAsParam?: boolean;
}

const QUICK_LINK_SPECS: QuickLinkSpec[] = [
  { key: 'link:documents', workspace: 'soviet', grant: 'Document:read:all', labelKey: 'linkDocuments', icon: 'description', routeName: 'documents' },
  { key: 'link:payments', workspace: 'cashier', grant: 'Payment:read:all', labelKey: 'linkPayments', icon: 'receipt_long', routeName: 'cashier-payments', usernameAsParam: true },
  { key: 'link:wallets', workspace: 'reports', grant: 'Registry:read', labelKey: 'linkWallets', icon: 'account_balance_wallet', routeName: 'reports-wallets-participants' },
  { key: 'link:operations', workspace: 'reports', grant: 'Registry:read', labelKey: 'linkOperations', icon: 'swap_horiz', routeName: 'reports-operations' },
  { key: 'link:processes', workspace: 'reports', grant: 'Registry:read', labelKey: 'linkProcesses', icon: 'account_tree', routeName: 'reports-processes' },
];

const returnOrigin = computed(() =>
  route.name === 'participant-details' ? 'participant-details' : 'participants',
);

const openQuickLink = (spec: QuickLinkSpec): void => {
  const coopname = route.params.coopname;
  const username = props.participant.username;
  const from = returnOrigin.value;
  const params = spec.usernameAsParam ? { coopname, username } : { coopname };
  const query = spec.usernameAsParam ? { from } : { username, from };
  void router.push({ name: spec.routeName, params, query });
};

const availableLinkSpecs = computed(() =>
  QUICK_LINK_SPECS.filter((spec) => desktop.hasGrant(spec.workspace, spec.grant)),
);

const allTabs = computed<PageTab[]>(() => [
  { key: 'overview', label: t('participants.participantDetails.overviewTab') },
  { key: 'profile', label: t('participants.participantDetails.profileTab') },
  { key: 'verification', label: t('participants.participantDetails.verificationTab') },
  ...(hasIntake.value
    ? [{ key: 'intake', label: t('participants.participantDetails.intakeTab') }]
    : []),
  ...availableLinkSpecs.value.map((spec) => ({
    key: spec.key,
    label: t(`participants.participantDetails.${spec.labelKey}`),
    icon: spec.icon,
  })),
]);

const onTabSelect = (tab: PageTab): void => {
  const external = availableLinkSpecs.value.find((spec) => spec.key === tab.key);
  if (external) {
    openQuickLink(external);
    return;
  }
  activeTab.value = tab.key;
};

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
}

/* Внутри дровера с `flush`: полоса табов примыкает к шапке от края до края,
   липнет к верху области прокрутки (top: 0) и лежит на чистом --p-surface. */
.participant-details--drawer :deep(.tabbar) {
  position: sticky;
  top: 0;
  z-index: 3;
  background: var(--p-surface);
}

.participant-details--drawer :deep(.tabbar__tabs) {
  padding: 0 var(--p-4);
}

.participant-details__body {
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}

.participant-details--drawer .participant-details__body {
  padding: var(--p-4) var(--p-5);
}

.participant-details__hero {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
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

.participant-details__rows {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.participant-details__verification-head {
  display: flex;
  align-items: center;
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
