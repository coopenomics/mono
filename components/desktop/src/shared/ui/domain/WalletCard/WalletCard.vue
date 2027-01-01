<template>
  <div
    :class="[
      'wallet',
      { 'wallet--row': compact, 'wallet--stacked': stacked, 'wallet--empty': empty, 'wallet--clickable': clickable, 'wallet--selected': selected },
    ]"
    :style="progStyle"
    :role="clickable ? 'button' : undefined"
    :tabindex="clickable ? 0 : undefined"
    :aria-pressed="clickable ? selected : undefined"
  >
    <span class="wallet__icon">
      <q-icon :name="resolvedIcon" />
    </span>

    <div class="wallet__body">
      <div class="wallet__main">
        <div class="wallet__title" :title="hint ? undefined : resolvedTitle">
          {{ resolvedTitle }}
          <q-icon v-if="hint" name="help_outline" class="wallet__hint">
            <q-tooltip max-width="320px">{{ hint }}</q-tooltip>
          </q-icon>
        </div>
        <div v-if="subtitle" class="wallet__sub" :title="subtitle">{{ subtitle }}</div>
      </div>

      <div class="wallet__amount">
        <div class="wallet__metric">
          <div class="wallet__metric-val">
            <template v-if="loading">—</template>
            <template v-else-if="empty">0,00<span class="ccy">{{ sign }}</span></template>
            <template v-else>{{ balance }}<span class="ccy">{{ sign }}</span></template>
          </div>
          <!-- Пустая строка снимает подпись: у суммы без условия («сейчас») подпись не нужна. -->
          <!-- Подпись под суммой — только заданная страницей: «Доступно» по
               умолчанию снято (слово владельца 08.12.2026) — кошелёк «В заказах»
               как раз недоступен, название кошелька и так говорит, что в нём. -->
          <div v-if="balanceLabel" class="wallet__metric-label">{{ balanceLabel }}</div>
        </div>

        <div v-if="lockedBalance !== undefined" class="wallet__locked-line">
          <q-icon name="lock" />
          {{ lockedLabel ?? $t('ui.walletCard.blockedLabel') }}: <b>{{ lockedBalance }}</b>
          <span class="ccy">&nbsp;{{ sign }}</span>
        </div>
      </div>

      <!-- Действие кошелька («конвертировать», «пополнить») живёт внутри
           карточки: снаружи кнопка выглядит потерянной, а плитка перестаёт
           читаться как законченный объект. -->
      <div v-if="$slots.actions" class="wallet__actions">
        <slot name="actions" />
      </div>
      <q-icon
        v-else-if="clickable && !stacked"
        name="chevron_right"
        size="18px"
        class="wallet__chevron"
        aria-hidden="true"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CSSProperties } from 'vue';
import type { WalletCardProps, WalletProgram } from './WalletCard.types';
import { t, uiLocale } from 'src/shared/i18n';
import { currencySign } from '@coopenomics/ui-kit';

const props = withDefaults(defineProps<WalletCardProps>(), {
  clickable: false,
  selected: false,
  loading: false,
  compact: false,
  stacked: false,
  empty: false,
});

/** Код токена из цепи — знаком валюты: RUB → ₽, USD → $ (formatMoney в ui-kit). */
const sign = computed(() => currencySign(props.symbol, uiLocale()));

const DEFAULT_TITLES: Record<WalletProgram, string> = {
  blagorost: t('ui.walletCard.blagorostName'),
  wallet: t('ui.walletCard.mainWalletName'),
  generator: t('ui.walletCard.generatorName'),
};

const DEFAULT_ICONS: Record<WalletProgram, string> = {
  blagorost: 'savings',
  wallet: 'account_balance_wallet',
  generator: 'bolt',
};

const resolvedTitle = computed(
  () => props.title ?? (props.program ? DEFAULT_TITLES[props.program] : ''),
);
const resolvedIcon = computed(
  () => props.icon ?? (props.program ? DEFAULT_ICONS[props.program] : 'savings'),
);

const progStyle = computed<CSSProperties>(() => {
  // Нейтральная карточка (или без программы) — иконка на surface-3,
  // не на canvas-2: иначе в dark icon-tile сливается с фоном карточки
  // (surface #141416 ≈ canvas-2 #111113).
  if (props.neutral || !props.program) {
    return {
      '--prog-bg': 'var(--p-surface-3)',
      '--prog-fg': 'var(--p-ink-1)',
    } as CSSProperties;
  }
  return {
    '--prog-bg': `var(--prog-${props.program}-soft)`,
    '--prog-fg': `var(--prog-${props.program})`,
  } as CSSProperties;
});
</script>

<style scoped>
.wallet__chevron {
  flex-shrink: 0;
  color: var(--p-ink-3);
  margin-left: var(--p-1, 4px);
  transition: color var(--p-dur-fast, 120ms), transform var(--p-dur-fast, 120ms);
}

.wallet--clickable:hover .wallet__chevron {
  color: var(--p-ink-1);
  transform: translateX(2px);
}

@media (max-width: 600px) {
  .wallet__chevron {
    display: none;
  }
}
</style>
