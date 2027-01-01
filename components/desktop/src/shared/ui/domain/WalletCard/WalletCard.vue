<template>
  <div
    :class="[
      'wallet',
      { 'wallet--tile': tile, 'wallet--row': compact, 'wallet--stacked': stacked, 'wallet--empty': empty, 'wallet--clickable': clickable, 'wallet--selected': selected },
    ]"
    :style="progStyle"
    :role="clickable ? 'button' : undefined"
    :tabindex="clickable ? 0 : undefined"
    :aria-pressed="clickable ? selected : undefined"
  >
    <template v-if="tile">
      <div class="wallet-tile__head">
        <div class="wallet-tile__head-row">
          <q-icon :name="resolvedIcon" size="18px" class="wallet-tile__icon" aria-hidden="true" />
          <div class="wallet-tile__title" :title="hint ? undefined : resolvedTitle">
            {{ resolvedTitle }}
            <q-icon v-if="hint" name="help_outline" class="wallet__hint">
              <q-tooltip max-width="320px">{{ hint }}</q-tooltip>
            </q-icon>
          </div>
          <q-icon
            v-if="clickable && !$slots.actions"
            name="chevron_right"
            size="18px"
            class="wallet__chevron"
            aria-hidden="true"
          />
        </div>
        <div v-if="subtitle" class="wallet-tile__sub" :title="subtitle">{{ subtitle }}</div>
      </div>

      <div class="wallet-tile__amount">
        <div class="wallet-tile__val">
          <template v-if="loading">—</template>
          <template v-else>
            <span class="wallet-tile__int">{{ balanceParts.integer }}</span>
            <span v-if="balanceParts.fraction" class="wallet-tile__frac">{{ balanceParts.fraction }}</span>
            <span v-if="sign" class="wallet-tile__ccy">{{ sign }}</span>
          </template>
        </div>
        <div v-if="balanceLabel" class="wallet__metric-label">{{ balanceLabel }}</div>
        <div v-if="lockedBalance !== undefined" class="wallet__locked-line wallet-tile__locked">
          <q-icon name="lock" />
          {{ lockedLabel ?? $t('ui.walletCard.blockedLabel') }}: <b>{{ lockedBalance }}</b>
          <span class="ccy">&nbsp;{{ sign }}</span>
        </div>
      </div>

      <div v-if="$slots.actions" class="wallet__actions">
        <slot name="actions" />
      </div>
    </template>

    <template v-else>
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
            <!-- Пустая строка снимает подпись: у суммы без условия («сейчас») подпись не выводится. -->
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
    </template>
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
  tile: false,
});

/** Код токена из цепи — знаком валюты: RUB → ₽, USD → $ (formatMoney в ui-kit). */
const sign = computed(() => currencySign(props.symbol, uiLocale()));

/** Разделяет сумму на целую и дробную часть для акцента на сумме в плиточном виде. */
const balanceParts = computed(() => {
  const raw = props.empty ? '0,00' : String(props.balance ?? '0,00').trim();
  const match = raw.match(/^([^.,]+)([.,]\d+)?$/);
  if (!match) return { integer: raw, fraction: '' };
  return { integer: match[1] ?? raw, fraction: match[2] ?? '' };
});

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

/* ─── Плиточный банковский вид (чистый монохром, выровненные линии) ─────── */
.wallet.wallet--tile {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  align-items: stretch;
  gap: var(--p-4, 16px);
  min-height: 156px;
  padding: var(--p-5, 20px);
  border-radius: var(--p-r-md, 12px);
  transition:
    border-color var(--p-dur-base, 180ms),
    background var(--p-dur-base, 180ms),
    box-shadow var(--p-dur-base, 180ms),
    transform var(--p-dur-fast, 120ms);
}

.wallet.wallet--tile.wallet--clickable:hover {
  border-color: var(--p-line-2);
  box-shadow: var(--p-shadow-pop);
  transform: translateY(-1px);
}

.wallet.wallet--tile.wallet--selected,
.wallet.wallet--tile.wallet--selected:hover {
  border-color: var(--p-primary);
  background: var(--p-surface);
  box-shadow: 0 0 0 1px var(--p-primary-line), var(--p-shadow-card);
  transform: none;
}

.wallet-tile__head {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
  min-width: 0;
}

.wallet-tile__head-row {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  min-width: 0;
}

.wallet-tile__icon {
  flex-shrink: 0;
  color: var(--p-ink-2);
}

.wallet-tile__title {
  flex: 1 1 auto;
  min-width: 0;
  font-size: var(--p-fs-h3, 15px);
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: var(--p-ls-h3, -0.005em);
  color: var(--p-ink);
  display: flex;
  align-items: center;
  gap: var(--p-1, 4px);
}

.wallet-tile__sub {
  font-size: var(--p-fs-body-sm, 13px);
  line-height: 1.45;
  color: var(--p-ink-2);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.wallet-tile__amount {
  margin-top: auto;
  padding-top: var(--p-3, 12px);
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
}

.wallet-tile__val {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}

.wallet-tile__int {
  font-size: 32px;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: var(--p-ink);
}

.wallet-tile__frac {
  font-size: 20px;
  font-weight: 500;
  letter-spacing: -0.014em;
  color: var(--p-ink-2);
}

.wallet-tile__ccy {
  margin-left: 5px;
  font-size: 20px;
  font-weight: 500;
  color: var(--p-ink-3);
}

.wallet--empty .wallet-tile__int {
  color: var(--p-ink-2);
}

.wallet-tile__locked {
  justify-content: flex-start;
  margin-top: var(--p-1, 4px);
}

@media (max-width: 600px) {
  .wallet:not(.wallet--tile) .wallet__chevron {
    display: none;
  }

  .wallet.wallet--tile {
    align-items: stretch;
    min-height: 136px;
    padding: var(--p-4, 16px);
    gap: var(--p-3, 12px);
  }

  .wallet-tile__int {
    font-size: 28px;
  }

  .wallet-tile__frac,
  .wallet-tile__ccy {
    font-size: 18px;
  }
}
</style>
