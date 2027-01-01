<template lang="pug">
BaseCard(
  :title='$t("security.pinCard.title")',
  :subtitle='$t("security.pinCard.subtitle")'
)
  //- PIN применим только к входу по паролю (ключ хранится в keystore CoopID).
  template(v-if='session.isCoopIdSession')
    .pin-card__row
      .pin-card__status
        .pin-card__ico-tile
          q-icon(
            :name='session.hasCustomPin ? "lock" : "lock_open"',
            size='18px'
          )
        .pin-card__text
          .pin-card__title(v-if='session.hasCustomPin') {{ $t('security.pinCard.setLabel') }}
          .pin-card__title(v-else) {{ $t('security.pinCard.notSetLabel') }}
          .pin-card__hint(v-if='session.hasCustomPin')
            | {{ $t('security.pinCard.requestedLine1') }}
            | {{ $t('security.pinCard.requestedLine2') }}
          .pin-card__hint(v-else)
            | {{ $t('security.pinCard.transparentLine1') }}
            | {{ $t('security.pinCard.transparentLine2') }}

      .pin-card__actions
        template(v-if='session.hasCustomPin')
          BaseButton(variant='secondary', size='sm', @click='askCurrentPin("change")') {{ $t('security.pinCard.change') }}
          BaseButton(
            variant='secondary',
            size='sm',
            :loading='removing',
            @click='askCurrentPin("remove")'
          ) {{ $t('security.pinCard.remove') }}
        BaseButton(v-else, variant='primary', size='sm', @click='openSet')
          template(#icon-left)
            q-icon(name='lock', size='16px')
          | {{ $t('security.pinCard.set') }}

  BaseBanner(v-else, variant='info')
    | {{ $t('security.pinCard.unavailableNote') }}

  SetPinDialog(v-model='setOpen')

  //- Сменить или снять PIN, не зная текущего, — то же самое, что обойти защиту:
  //- любой, кто сел за незапертое устройство, снимал бы его одним нажатием.
  ConfirmPinDialog(
    v-model='confirmOpen',
    :title='pending === "remove" ? $t("security.pinCard.removeDialogTitle") : $t("security.pinCard.changeDialogTitle")',
    :lead='pending === "remove" ? $t("security.pinCard.removeHint") : $t("security.pinCard.changeHint")',
    @confirmed='onConfirmed'
  )
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import { BaseBanner, BaseButton, BaseCard } from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useSessionStore } from 'src/entities/Session';
import SetPinDialog from './SetPinDialog.vue';
import ConfirmPinDialog from './ConfirmPinDialog.vue';
import { t } from 'src/shared/i18n';

const session = useSessionStore();

const setOpen = ref(false);
const confirmOpen = ref(false);
const pending = ref<'change' | 'remove' | null>(null);
const removing = ref(false);

function openSet(): void {
  setOpen.value = true;
}

/** Спросить текущий PIN, прежде чем менять или снимать его. */
function askCurrentPin(action: 'change' | 'remove'): void {
  pending.value = action;
  confirmOpen.value = true;
}

async function onConfirmed(): Promise<void> {
  const action = pending.value;
  pending.value = null;
  if (action === 'change') {
    openSet();
    return;
  }
  await removePin();
}

async function removePin(): Promise<void> {
  removing.value = true;
  try {
    await session.removeCustomPin();
    SuccessAlert(t('security.pinCard.removed'));
  } catch (e) {
    FailAlert(e);
  } finally {
    removing.value = false;
  }
}
</script>

<style scoped>
.pin-card__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-4);
  flex-wrap: wrap;
}
.pin-card__status {
  display: flex;
  align-items: center;
  gap: var(--p-3);
  flex: 1 1 280px;
  min-width: 0;
}
.pin-card__ico-tile {
  width: 36px;
  height: 36px;
  border-radius: var(--p-r-sm);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  color: var(--p-ink-2);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.pin-card__text {
  min-width: 0;
}
.pin-card__title {
  font-weight: 500;
  color: var(--p-ink);
}
.pin-card__hint {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  line-height: var(--p-lh-body-sm);
  margin-top: 2px;
}
.pin-card__actions {
  display: flex;
  gap: var(--p-2);
  flex-shrink: 0;
  flex-wrap: wrap;
}
</style>
