<template lang="pug">
.vote-controls
  //- Против
  .vote-side
    button.vote-btn.vote-btn--against(
      type='button',
      :class='{ "is-active": isVotedAgainst(decision), "is-locked": lockedAgainst }',
      :disabled='lockedAgainst',
      @click.stop='$emit("vote-against")'
    )
      q-icon(name='thumb_down', size='15px')
      span.vote-btn__count {{ decision.votes_against.length }}
      q-tooltip(v-if='isVotedAgainst(decision) && !lockedAgainst') {{ $t('questions.votingButtons.cancelHint') }}
    .vote-voters(v-if='decision.votes_against_certificates?.length')
      span.vote-voter(
        v-for='c in decision.votes_against_certificates',
        :key='getVoterKey(c)'
      ) {{ getShortNameFromCertificate(c) }}

  //- Индикатор исхода: красный крестик при отрицательном консенсусе (против
  //- большинства), иначе галочка — закрашивается, когда собрано достаточно «за».
  .vote-status
    q-icon(
      v-if='isRejected',
      name='cancel',
      size='28px',
      color='negative'
    )
      q-tooltip {{ $t('questions.votingButtons.rejected') }}
    q-checkbox(
      v-else,
      :model-value='approved',
      disable,
      color='primary',
      size='md'
    )
      q-tooltip {{ approved ? $t('questions.votingButtons.approved') : $t('questions.votingButtons.pending') }}

  //- За
  .vote-side
    button.vote-btn.vote-btn--for(
      type='button',
      :class='{ "is-active": isVotedFor(decision), "is-locked": lockedFor }',
      :disabled='lockedFor',
      @click.stop='$emit("vote-for")'
    )
      span.vote-btn__count {{ decision.votes_for.length }}
      q-icon(name='thumb_up', size='15px')
      q-tooltip(v-if='isVotedFor(decision) && !lockedFor') {{ $t('questions.votingButtons.cancelHint') }}
    .vote-voters(v-if='decision.votes_for_certificates?.length')
      span.vote-voter(
        v-for='c in decision.votes_for_certificates',
        :key='getVoterKey(c)'
      ) {{ getShortNameFromCertificate(c) }}
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { getShortNameFromCertificate } from 'src/shared/lib/utils/getNameFromCertificate'

const props = defineProps({
  decision: {
    type: Object,
    required: true
  },
  isRejected: {
    type: Boolean,
    default: false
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

// Выбранная кнопка остаётся нажимаемой: повторное нажатие снимает голос.
// Другая кнопка заблокирована, пока голос не снят. Утверждённое решение
// подписано протоколом — голос по нему не меняется.
const lockedFor = computed(() =>
  Boolean(props.decision.authorized) || (props.isVotedAny(props.decision) && !props.isVotedFor(props.decision))
)
const lockedAgainst = computed(() =>
  Boolean(props.decision.authorized) || (props.isVotedAny(props.decision) && !props.isVotedAgainst(props.decision))
)

const getVoterKey = (certificate: any) => {
  if (certificate.username) return certificate.username
  if (certificate.first_name && certificate.last_name) {
    return `${certificate.last_name}_${certificate.first_name}`
  }
  if (certificate.short_name) return certificate.short_name
  return Math.random().toString()
}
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
  gap: var(--p-2, 8px);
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
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-sm, 8px);
  color: var(--p-ink-1);
  font-weight: 600;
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
.vote-btn.is-locked:not(.is-active) {
  opacity: 0.45;
}

.vote-status {
  display: flex;
  align-items: center;
  height: 34px;
}

.vote-voters {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  max-width: 110px;
}
.vote-voter {
  font-size: var(--p-fs-eyebrow, 11px);
  line-height: 1.25;
  text-align: center;
  color: var(--p-ink-2);
  overflow-wrap: anywhere;
}
</style>
