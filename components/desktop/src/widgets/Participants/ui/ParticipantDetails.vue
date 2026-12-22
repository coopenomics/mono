<template lang="pug">
.participant-details(:class='{ "participant-details--drawer": inDrawer }')
  //- Единая полоса навигации по пайщику: локальные разделы (Обзор,
  //- Верификация, Вступление) и переходы в связанные реестры ядра с иконкой
  //- перехода на другую страницу (Документы, Платежи, Кошельки, Операции, Процессы).
  PageTabs(
    :tabs='allTabs',
    :active-key='activeTab',
    :hoist='hoistTabs',
    @select='onTabSelect'
  )

  //- ─── Раздел «Обзор»: компактная сводка и редактируемая анкета ─────────────
  .participant-details__body(v-show='activeTab === "overview"')
    .participant-summary
      .participant-summary__head(v-if='inDrawer')
        .participant-summary__identity
          AccountBadge(:account-name='participant.username', size='sm')
          span.participant-summary__sep(v-if='typeLabel') ·
          span.participant-summary__type(v-if='typeLabel') {{ typeLabel }}
        .status-indicator(:class='`status-indicator--${statusBadge.variant}`')
          span.status-indicator__dot
          span {{ statusBadge.label }}

      .meta-strip
        .meta-item(v-if='primaryDate')
          .meta-item__label {{ primaryDate.label }}
          .meta-item__value {{ primaryDate.value }}
          q-tooltip(v-if='datesTooltip') {{ datesTooltip }}
        button.meta-item.meta-item--action(type='button', @click='activeTab = "verification"')
          .meta-item__label {{ $t('participants.participantDetails.verificationTab') }}
          .meta-item__value
            span {{ verificationSummaryLabel }}
            q-icon.meta-item__chevron(name='chevron_right', size='14px')
        .meta-item(v-if='branchLabel')
          .meta-item__label {{ $t('participants.participantDetails.branchLabel') }}
          .meta-item__value {{ branchLabel }}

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

  //- ─── Раздел «Верификация»: лестница уровней и безопасность входа ─────────
  .participant-details__body(v-show='activeTab === "verification"')
    .verif-card
      .verif-card__head
        .verif-card__title-block
          .verif-card__title {{ $t('participants.participantDetails.verificationTitle') }}
          .verif-card__subtitle {{ verificationSubtitle }}
        VerifyIdentityActions(
          :participant='participant',
          @changed='emit("verification-changed")'
        )

      .verif-steps
        .verif-step(v-for='step in verificationSteps', :key='step.type')
          q-icon.verif-step__icon(
            :name='step.passed ? "check_circle" : "radio_button_unchecked"',
            :class='{ "verif-step__icon--passed": step.passed }',
            size='20px'
          )
          .verif-step__body
            .verif-step__title {{ step.title }}
            .verif-step__desc {{ step.description }}
          span.verif-step__state(:class='{ "verif-step__state--passed": step.passed }')
            | {{ step.passed ? $t('participants.participantDetails.stepPassed') : $t('participants.participantDetails.stepNotPassed') }}

    ResetTwoFactorAction(:participant='participant')

  //- ─── Раздел «Вступление» (монтируется скрыто, чтобы узнать наличие данных) ─
  .participant-details__body(v-show='activeTab === "intake"')
    .intake-card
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
import { PageTabs } from '@coopenomics/ui-kit';
import type { PageTab } from '@coopenomics/ui-kit';
import { AccountBadge } from 'src/shared/ui/domain';
import { useDesktopStore } from 'src/entities/Desktop';
import { getAccountStatusBadge } from 'src/entities/Account';
import {
  highestVerificationLevel,
  participantVerificationView,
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
  formatAccountDay,
  getAccountAddedRaw,
  getAccountJoinedRaw,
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
  routeName: string;
  usernameAsParam?: boolean;
}

const QUICK_LINK_SPECS: QuickLinkSpec[] = [
  { key: 'link:documents', workspace: 'soviet', grant: 'Document:read:all', labelKey: 'linkDocuments', routeName: 'documents' },
  { key: 'link:payments', workspace: 'cashier', grant: 'Payment:read:all', labelKey: 'linkPayments', routeName: 'cashier-payments', usernameAsParam: true },
  { key: 'link:wallets', workspace: 'reports', grant: 'Registry:read', labelKey: 'linkWallets', routeName: 'reports-wallets-participants' },
  { key: 'link:operations', workspace: 'reports', grant: 'Registry:read', labelKey: 'linkOperations', routeName: 'reports-operations' },
  { key: 'link:processes', workspace: 'reports', grant: 'Registry:read', labelKey: 'linkProcesses', routeName: 'reports-processes' },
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
  { key: 'verification', label: t('participants.participantDetails.verificationTab') },
  ...(hasIntake.value
    ? [{ key: 'intake', label: t('participants.participantDetails.intakeTab') }]
    : []),
  ...availableLinkSpecs.value.map((spec) => ({
    key: spec.key,
    label: t(`participants.participantDetails.${spec.labelKey}`),
    icon: 'open_in_new',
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

const primaryDate = computed<{ label: string; value: string } | null>(() => {
  const joined = formatAccountDay(getAccountJoinedRaw(props.participant));
  if (joined) return { label: t('participants.participantDetails.joinedShortLabel'), value: joined };
  const added = formatAccountDay(getAccountAddedRaw(props.participant));
  if (added) return { label: t('participants.participantDetails.addedAtLabel'), value: added };
  return null;
});

const datesTooltip = computed(() => {
  const joined = formatAccountDateTime(getAccountJoinedRaw(props.participant));
  const added = formatAccountDateTime(getAccountAddedRaw(props.participant));
  const parts: string[] = [];
  if (joined) parts.push(`${t('participants.participantDetails.joinedAtLabel')}: ${joined}`);
  if (added) parts.push(`${t('participants.participantDetails.addedAtLabel')}: ${added}`);
  return parts.join(' · ');
});

const branchLabel = computed(() => {
  const braname = props.participant.participant_account?.braname;
  if (!braname) return '';
  return props.naming?.branchName?.(braname) || braname;
});

// ─── Верификация: лестница уровней (Начальный → Базовый) ─────────────────────
const verificationLevels = computed(() => participantVerificationView(props.participant, props.naming));
const currentLevel = computed(() => highestVerificationLevel(verificationLevels.value));

const verificationSummaryLabel = computed(() =>
  currentLevel.value ? currentLevel.value.short : t('participants.participantDetails.notVerified'),
);

const verificationSubtitle = computed(() => {
  if (!currentLevel.value) return t('participants.participantDetails.verificationNoneSubtitle');
  return t('participants.participantDetails.verificationCurrentSubtitle', {
    level: currentLevel.value.short.toLowerCase(),
  });
});

interface VerificationStepRow {
  type: string;
  title: string;
  description: string;
  passed: boolean;
}

const verificationSteps = computed<VerificationStepRow[]>(() => {
  const byType = new Map(verificationLevels.value.map((level) => [level.type, level]));
  const baseline = byType.get('coop_baseline');
  const passport = byType.get('passport_onsite');

  return [
    {
      type: 'coop_baseline',
      title: t('participants.participantDetails.stepBaselineTitle'),
      description: baseline
        ? [t('participants.participantDetails.stepBaselinePassedDesc'), baseline.hint].filter(Boolean).join(' · ')
        : t('participants.participantDetails.stepBaselinePendingDesc'),
      passed: Boolean(baseline),
    },
    {
      type: 'passport_onsite',
      title: t('participants.participantDetails.stepPassportTitle'),
      description: passport
        ? [t('participants.participantDetails.stepPassportPassedDesc'), passport.hint].filter(Boolean).join(' · ')
        : t('participants.participantDetails.stepPassportPendingDesc'),
      passed: Boolean(passport),
    },
  ];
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
  gap: var(--p-4);
}

.participant-details--drawer .participant-details__body {
  padding: var(--p-4) var(--p-5);
}

/* ─── Обзор: компактная полоса свойств в стиле Linear / GitHub ───────────── */
.participant-summary {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.participant-summary__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.participant-summary__identity {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.participant-summary__sep {
  color: var(--p-line-2);
}

.participant-summary__type {
  color: var(--p-ink-2);
}

.status-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  color: var(--p-ink-2);

  &__dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--p-ink-3);
    flex-shrink: 0;
  }

  &--pos &__dot {
    background: var(--p-pos);
  }

  &--warn &__dot {
    background: var(--p-warn);
  }

  &--neg &__dot {
    background: var(--p-neg);
  }

  &--info &__dot {
    background: var(--p-info);
  }
}

.meta-strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: var(--p-3);
}

.meta-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  font-family: inherit;
  text-align: left;

  &--action {
    cursor: pointer;

    &:hover .meta-item__value {
      color: var(--p-primary);
    }

    &:hover .meta-item__chevron {
      transform: translateX(2px);
    }
  }
}

.meta-item__label {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
}

.meta-item__value {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  color: var(--p-ink);
  font-variant-numeric: tabular-nums;
  transition: color var(--p-dur-fast) var(--p-ease-standard);
}

.meta-item__chevron {
  color: var(--p-ink-3);
  transition: transform var(--p-dur-fast) var(--p-ease-standard);
}

/* ─── Верификация: карточка ступеней в стиле GitHub / Stripe ─────────────── */
.verif-card {
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  background: var(--p-surface);
  overflow: hidden;
}

.verif-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-3);
  padding: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.verif-card__title-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.verif-card__title {
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}

.verif-card__subtitle {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.verif-steps {
  display: flex;
  flex-direction: column;
}

.verif-step {
  display: flex;
  align-items: flex-start;
  gap: var(--p-3);
  padding: var(--p-3) var(--p-4);
  border-bottom: 1px solid var(--p-line);

  &:last-child {
    border-bottom: none;
  }
}

.verif-step__icon {
  margin-top: 1px;
  flex-shrink: 0;
  color: var(--p-ink-3);

  &--passed {
    color: var(--p-pos);
  }
}

.verif-step__body {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.verif-step__title {
  font-size: var(--p-fs-body);
  font-weight: 500;
  color: var(--p-ink);
}

.verif-step__desc {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  color: var(--p-ink-3);
}

.verif-step__state {
  flex-shrink: 0;
  font-size: var(--p-fs-meta);
  font-weight: 500;
  color: var(--p-ink-3);
  white-space: nowrap;

  &--passed {
    color: var(--p-pos);
  }
}

/* ─── Вступление: карточка с рамкой, единая с Верификацией ───────────────── */
.intake-card {
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  background: var(--p-surface);
  padding: var(--p-4);
}
</style>
