<template lang="pug">
BaseDialog(
  :model-value="state.open"
  :title="state.options.title"
  size="sm"
  :close-on-backdrop="false"
  @update:model-value="(v) => !v && answer(false)"
)
  .confirm-dialog__body
    p.confirm-dialog__message(v-if="state.options.message") {{ state.options.message }}
    .confirm-dialog__note(v-if="state.options.note")
      q-icon.confirm-dialog__note-icon(name="info_outline" size="15px")
      span {{ state.options.note }}

  template(#footer)
    BaseButton(variant="ghost" @click="answer(false)") {{ state.options.cancelLabel || lt('common.action.cancel') }}
    BaseButton(:variant="state.options.danger ? 'danger' : 'primary'" @click="answer(true)") {{ state.options.confirmLabel || lt('common.action.confirm') }}
</template>

<script setup lang="ts">
import { lt } from '@coopenomics/i18n';
import { useConfirmState } from '../../lib/useConfirm';
import { BaseButton, BaseDialog } from '../../base';

/**
 * Окно подтверждения платформы: живёт одно на всё приложение глобальным
 * оверлеем и показывается по вызову `useConfirm().confirm(...)`. Системный
 * `window.confirm` и самодельные диалоги «вы уверены?» заменяет оно.
 */
const { state, answer } = useConfirmState();
</script>

<style scoped>
.confirm-dialog__body {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.confirm-dialog__message {
  margin: 0;
  font-size: var(--p-fs-body-sm);
  line-height: 1.5;
  color: var(--p-ink-2);
}

.confirm-dialog__note {
  display: flex;
  align-items: flex-start;
  gap: var(--p-2);
  padding: 8px 10px;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-sm);
  background: var(--p-canvas);
  font-size: 12px;
  line-height: 1.4;
  color: var(--p-ink-2);
}

.confirm-dialog__note-icon {
  color: var(--p-ink-3);
  flex-shrink: 0;
  margin-top: 1px;
}
</style>
