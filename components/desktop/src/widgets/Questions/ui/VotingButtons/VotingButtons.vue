<template lang="pug">
.vote-controls
  //- Против
  .vote-side
    button.vote-btn.vote-btn--against(
      type='button',
      :class='{ "is-active": isVotedAgainst(decision), "is-locked": lockedAgainst, "is-loading": loadingAgainst }',
      :disabled='lockedAgainst',
      :aria-busy='loadingAgainst || undefined',
      @click.stop='$emit("vote-against")'
    )
      q-spinner(v-if='loadingAgainst', size='15px')
      q-icon(v-else, name='thumb_down', size='15px')
      span.vote-btn__count {{ decision.votes_against.length }}
      q-tooltip(v-if='isVotedAgainst(decision) && !lockedAgainst') {{ $t('questions.votingButtons.cancelHint') }}
    .vote-voters(:title='againstVoters.tooltip || undefined')
      span.vote-voter(v-if='againstVoters.label') {{ againstVoters.label }}
      q-tooltip(v-if='againstVoters.tooltip') {{ againstVoters.tooltip }}

  //- Индикатор исхода: красный крестик при отрицательном консенсусе, зелёная
  //- галочка при наборе голосов «за», приглушённый круг в ожидании кворума.
  .vote-status
    q-icon(
      v-if='isRejected',
      name='cancel',
      size='20px',
      color='negative'
    )
      q-tooltip {{ $t('questions.votingButtons.rejected') }}
    q-icon(
      v-else-if='approved',
      name='check_circle',
      size='20px',
      color='positive'
    )
      q-tooltip {{ $t('questions.votingButtons.approved') }}
    q-icon.vote-status__pending(
      v-else,
      name='radio_button_unchecked',
      size='20px'
    )
      q-tooltip {{ $t('questions.votingButtons.pending') }}

  //- За
  .vote-side
    button.vote-btn.vote-btn--for(
      type='button',
      :class='{ "is-active": isVotedFor(decision), "is-locked": lockedFor, "is-loading": loadingFor }',
      :disabled='lockedFor',
      :aria-busy='loadingFor || undefined',
      @click.stop='$emit("vote-for")'
    )
      span.vote-btn__count {{ decision.votes_for.length }}
      q-spinner(v-if='loadingFor', size='15px')
      q-icon(v-else, name='thumb_up', size='15px')
      q-tooltip(v-if='isVotedFor(decision) && !lockedFor') {{ $t('questions.votingButtons.cancelHint') }}
    .vote-voters(:title='forVoters.tooltip || undefined')
      span.vote-voter(v-if='forVoters.label') {{ forVoters.label }}
      q-tooltip(v-if='forVoters.tooltip') {{ forVoters.tooltip }}
</template>

<script setup lang="ts">
import { computed, type PropType } from 'vue'
import { getShortNameFromCertificate } from 'src/shared/lib/utils/getNameFromCertificate'
import { type AgendaActionKind, voteButtonLocked, votedSide } from 'src/entities/Agenda/lib/vote'

const props = defineProps({
  decision: {
    type: Object,
    required: true
  },
  isRejected: {
    type: Boolean,
    default: false
  },
  processingAction: {
    type: String as PropType<AgendaActionKind | null>,
    default: null
  },
  isVotedFor: {
    type: Function,
    required: true
  },
  isVotedAgainst: {
    type: Function,
    required: true
  },
  isVotedAny: {
    type: Function,
    required: true
  }
})

defineEmits(['vote-for', 'vote-against'])

const approved = computed(() => props.decision.approved)
const loadingFor = computed(() => props.processingAction === 'vote-for')
const loadingAgainst = computed(() => props.processingAction === 'vote-against')
const isBusy = computed(() => Boolean(props.processingAction))

// Выбранная кнопка снимает голос повторным нажатием, другая заблокирована до
// снятия; по утверждённому решению и на время отправки голоса кнопки блокируются.
const voted = computed(() => votedSide(props.isVotedFor(props.decision), props.isVotedAgainst(props.decision)))
const lockedFor = computed(() => isBusy.value || voteButtonLocked(voted.value, 'for', Boolean(props.decision.authorized)))
const lockedAgainst = computed(() => isBusy.value || voteButtonLocked(voted.value, 'against', Boolean(props.decision.authorized)))

function summarizeVoters(certificates: any[] | undefined): { label: string; tooltip: string } {
  const names = (certificates ?? [])
    .map((c) => getShortNameFromCertificate(c))
    .filter((name): name is string => Boolean(name && name.trim()));
  if (names.length === 0) return { label: '', tooltip: '' };
  if (names.length === 1) return { label: names[0], tooltip: '' };
  return {
    label: `${names[0]} +${names.length - 1}`,
    tooltip: names.join(', '),
  };
}

const againstVoters = computed(() => summarizeVoters(props.decision.votes_against_certificates));
const forVoters = computed(() => summarizeVoters(props.decision.votes_for_certificates));
</script>

<style lang="scss" scoped>
.vote-controls {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: var(--p-3, 12px);
}

.vote-side {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--p-1, 4px);
  min-width: 64px;
}

/* Кнопка голоса — спокойная поверхность, токены pos/neg на активе и hover */
.vote-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 64px;
  height: 34px;
  padding: 0 var(--p-3, 12px);
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-sm, 8px);
  color: var(--p-ink-1);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background-color var(--p-dur-fast, 120ms) var(--p-ease-standard),
    border-color var(--p-dur-fast, 120ms) var(--p-ease-standard),
    color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.vote-btn__count {
  font-size: var(--p-fs-body, 14px);
  line-height: 1;
}

.vote-btn--against:not(.is-locked):hover {
  border-color: var(--p-neg);
  color: var(--p-neg);
}
.vote-btn--for:not(.is-locked):hover {
  border-color: var(--p-pos);
  color: var(--p-pos);
}

.vote-btn--against.is-active {
  background: var(--p-neg-soft);
  border-color: var(--p-neg);
  color: var(--p-neg);
}
.vote-btn--for.is-active {
  background: var(--p-pos-soft);
  border-color: var(--p-pos);
  color: var(--p-pos);
}

/* Заблокирована, но не выбранная — приглушаем; выбранная снимает голос по нажатию */
.vote-btn.is-locked {
  cursor: default;
}
.vote-btn.is-locked:not(.is-active):not(.is-loading) {
  opacity: 0.45;
}
.vote-btn.is-loading {
  cursor: wait;
}

.vote-status {
  display: flex;
  align-items: center;
  height: 34px;
}

.vote-status__pending {
  color: var(--p-ink-4);
}

/* Фиксированная однострочная резервная полоса под кнопкой голоса:
   карточка и кнопка «Утвердить» не прыгают при появлении и снятии голосов. */
.vote-voters {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 16px;
  max-width: 116px;
}
.vote-voter {
  font-size: var(--p-fs-eyebrow, 11px);
  line-height: 16px;
  text-align: center;
  color: var(--p-ink-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
