<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { uiLocale, t } from 'src/shared/i18n';
import { useFirstLoad } from 'src/shared/lib/composables';
import { debounce, Dialog } from 'quasar';
import { useRoute, useRouter } from 'vue-router';
import { FailAlert, NotifyAlert } from 'src/shared/api';
import { useSystemStore } from 'src/entities/System/model';
import {
  useMarketplaceCartStore,
  type IMarketplaceCartItem,
} from 'src/entities/MarketplaceCart';
import { BaseCard, BaseButton, BaseChip, BaseDialog, EmptyState } from '@coopenomics/ui-kit';
import { DepositButton } from 'src/features/Wallet/DepositToWallet';
import { KUHeaderBar } from 'src/widgets/Marketplace/KUHeaderBar';
import { marketplaceOrderUnitLabel } from 'src/shared/lib/consts';
import { formatAssetsInText } from 'src/shared/lib/utils/formatAsset2Digits';
import {
  marketLiveTables,
  getMembershipFeePercent,
  applyMembershipFee,
  saleQuantityStep,
  quantizeSaleQuantity,
} from 'src/shared/lib/marketplace';

/**
 * Эпик 16 / Story 16.1 + 16.2: страница корзины заказчика и оформление.
 *
 * Корзина — точка оформления: позиции (одна корзина — один КУ), правка
 * количества, удаление, агрегаты. «Оформить заказ» вызывает
 * `marketplaceCheckoutCart` → создаёт заказы под общим checkout_id на текущий
 * КУ одной транзакцией вместе с переводом по заявлению: отказ цепи откатывает
 * всё и показывается ошибкой. Позиции, которые оформить нельзя, в транзакцию
 * не входят и остаются в корзине (failed_lines) для повтора тем же checkout_id.
 *
 * Раскладка — две колонки: слева список позиций (миниатюра, имя, степпер
 * количества, сумма строки), справа липкая карточка-сводка «Ваш заказ» с итогом
 * и кнопкой оформления. Это убирает «комканность» и прыжки поля ввода.
 */
const route = useRoute();
const router = useRouter();
const system = useSystemStore();
const cartStore = useMarketplaceCartStore();
/** Каркас — только на первой загрузке; дочитка обновляет молча. */
const firstLoad = useFirstLoad(() => cartStore.loading);

const coopname = computed(() => String(route.params.coopname ?? ''));

const symbol = computed(() => system.governSymbol);

// Подпись базовой единицы измерения: «кг», «л», «шт».
function unitShort(u: string | null | undefined): string {
  return marketplaceOrderUnitLabel(u);
}

function money(value: string | number | null | undefined): string {
  return Number(value ?? 0).toLocaleString(uiLocale());
}

// Позиции корзины приходят с бэка без взноса (price_per_unit/line_total —
// сырые себестоимость/сумма). Заказчику показываем везде цену с учётом
// взноса — как в каталоге и в «Итого» ниже, иначе строка и сумма расходятся
// (строка «1000 ₽», а «Итого» — уже «1300 ₽»).
function moneyWithFee(value: string | number | null | undefined): string {
  return money(applyMembershipFee(Number(value ?? 0), feePercent.value));
}

// Эпик 18: упаковочная позиция — целое число упаковок; по мере — дробное в
// базовой единице (штука неделима). Шаг/квантование — общий helper (см. также
// AddToCartDialog.vue, StockRestockPanel.vue).
function stepFor(item: IMarketplaceCartItem): number {
  return saleQuantityStep(item);
}
// Подпись единицы отпуска: упаковкой — «упак. 0,5 л» (package_label), иначе базовая.
function saleUnitLabel(item: IMarketplaceCartItem): string {
  return item.package_label ?? unitShort(item.unit_of_measure);
}
function quantize(item: IMarketplaceCartItem, v: number): number {
  return quantizeSaleQuantity(item, v);
}
// Причина недоступности: у заказчика на каждую — своё действие. Изменившаяся
// упаковка требует выбрать её заново, недоставка на КУ — сменить пункт выдачи.
const BLOCKER_LABELS: Record<string, string> = {
  OFFER_GONE: t('marketplace.cart.offerUnavailableError'),
  PACKAGE_GONE: t('marketplace.cart.packageChangedError'),
  NOT_DELIVERED_TO_POINT: t('marketplace.cart.notAvailableAtPointError'),
};
function blockerLabel(item: IMarketplaceCartItem): string {
  return BLOCKER_LABELS[item.blocker ?? ''] ?? t('marketplace.cart.notAvailableAtPointError');
}

// Низкоуровневый коммит количества (> 0). Кламп делает changeQty.
async function setQty(offerId: string, next: number, packageId: string | null): Promise<void> {
  if (next <= 0 || cartStore.mutating) return;
  try {
    await cartStore.setQty(offerId, next, packageId);
  } catch (e) {
    FailAlert(e);
  }
}

// Максимум на предложении (null = без ограничения).
function maxOf(item: IMarketplaceCartItem): number | null {
  return item.max_available ?? null;
}

function atMax(item: IMarketplaceCartItem): boolean {
  const max = maxOf(item);
  return max != null && item.quantity >= max;
}

// Кламп к [step, max] и коммит, если значение изменилось. Возвращает итог.
function changeQty(item: IMarketplaceCartItem, next: number): number {
  let n = quantize(item, next);
  const min = stepFor(item);
  if (!Number.isFinite(n) || n < min) n = min;
  const max = maxOf(item);
  if (max != null && n > max) {
    n = max;
    NotifyAlert(t('marketplace.cart.maxAvailableError', { max, unit: saleUnitLabel(item) }));
  }
  if (n !== item.quantity) void setQty(item.offer_id, n, item.package_id ?? null);
  return n;
}

// Прямой ввод в поле количества: парсим, клампим, ПЕРЕЗАПИСЫВАЕМ значение в DOM
// (чтобы мусор/превышение сразу заменились на корректное число — без скачка
// вёрстки, поле остаётся частью степпера).
function onQtyInput(item: IMarketplaceCartItem, ev: Event): void {
  const el = ev.target as HTMLInputElement;
  const parsed = Number(el.value);
  const next = Number.isFinite(parsed) && parsed > 0 ? parsed : item.quantity;
  el.value = String(changeQty(item, next));
}

// Enter — снять фокус (коммит уже идёт по @change). Каст в .ts, не в template:
// Vue парсит template-выражения как JS, `as` там ломает boot (SyntaxError).
function blurOnEnter(ev: Event): void {
  (ev.target as HTMLInputElement).blur();
}

async function onRemove(offerId: string, packageId: string | null): Promise<void> {
  try {
    await cartStore.removeItem(offerId, packageId);
  } catch (e) {
    FailAlert(e);
  }
}

function onClear(): void {
  Dialog.create({
    title: t('marketplace.cart.clearConfirmTitle'),
    message: t('marketplace.cart.clearConfirmMessage'),
    cancel: { label: t('common.action.cancel'), flat: true },
    ok: { label: t('marketplace.cart.clearConfirm'), color: 'negative', unelevated: true },
    persistent: true,
  }).onOk(async () => {
    try {
      await cartStore.clear();
    } catch (e) {
      FailAlert(e);
    }
  });
}

// Оформление → отдельная страница подтверждения (итог не показываем в корзине,
// которая после оформления пустеет). Результат уезжает в стор (lastCheckout),
// confirmation-страница его читает.
/**
 * Нехватка средств — не ошибка, а развилка: человеку нужно внести взнос и
 * вернуться к оформлению. Раньше сообщение просто гасло тостом, и заказчик
 * шёл искать кошелёк на другом столе (жалоба 12.08). Поэтому такой ответ
 * ловим отдельно и предлагаем пополнение прямо здесь.
 */
const insufficientOpen = ref(false);
const insufficientMessage = ref('');

function isInsufficientFunds(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /недостаточно средств/i.test(message);
}

async function onCheckout(): Promise<void> {
  try {
    await cartStore.checkout();
    void router.push({
      name: 'marketplace-order-confirmation',
      params: { coopname: coopname.value },
    });
  } catch (e) {
    if (isInsufficientFunds(e)) {
      // Суммы в тексте ошибки приходят из цепи в сыром виде «1300.0000 RUB» —
      // прогоняем через тот же форматтер, что и тосты ошибок.
      insufficientMessage.value = formatAssetsInText(
        e instanceof Error ? e.message : String(e),
      );
      insufficientOpen.value = true;
      return;
    }
    FailAlert(e);
  }
}

function goToCatalog(): void {
  void router.push({ name: 'marketplace-catalog', params: { coopname: coopname.value } });
}

// Клик по позиции ведёт на полную карточку предложения (как из каталога).
// `from=cart` — чтобы кнопка «назад» на карточке называлась «В корзину».
function goToDetail(offerId: string): void {
  void router.push({
    name: 'marketplace-offer-detail',
    params: { coopname: coopname.value, offerId },
    query: { from: 'cart' },
  });
}

// Realtime: остаток позиции из корзины изменился (другие пайщики выкупают
// предложение) — перечитываем корзину, чтобы оформление не упёрлось в
// устаревшее количество. Реагируем только на свои offer_id.
const reloadLive = debounce(() => {
  if (cartStore.loading) return;
  void cartStore.load();
}, 400);
useLiveReload(marketLiveTables('cart', 'offer'), () => reloadLive());

// requirement b6: членский взнос входит в общую стоимость заказа. В каталоге и
// в строках корзины — одной цифрой, с учётом взноса (непривычно и избыточно
// объяснять на каждой позиции). В сводке «Ваш заказ» — наоборот, раскладываем
// на стоимость товаров + взнос отдельной строкой (жалоба 2026-08-02: сумма
// «120 ₽» без объяснения выглядела как ошибка — «молоко же 100 ₽»).
const feePercent = ref(0);
const totalWithFee = computed(() => applyMembershipFee(Number(cartStore.totalCost), feePercent.value));
const feeAmount = computed(() => totalWithFee.value - Number(cartStore.totalCost));

onMounted(async () => {
  try {
    feePercent.value = await getMembershipFeePercent();
  } catch {
    // Без ставки показываем сводку без строки взноса.
  }
  try {
    await cartStore.load();
  } catch (e) {
    FailAlert(e);
  }
});
</script>

<template lang="pug">
q-page.mp-cart.mp-role-orderer(role="region", :aria-label="$t('marketplace.cart.pageAriaLabel')")
  KUHeaderBar(:coopname="coopname")

  //- Канон: первичная загрузка — скелетон-строки позиций, не перекрывающий спиннер.
  BaseCard.mp-cart__skel(v-if="firstLoad && !cartStore.cart")
    .mp-cart__skel-line(v-for="n in 4", :key="`skel-${n}`")
      .skel.mp-cart__skel-thumb
      .mp-cart__skel-text
        .skel.skel--title.mp-cart__skel-l1
        .skel.skel--text.mp-cart__skel-l2
      .skel.skel--num.mp-cart__skel-sum

  //- Пустая корзина — ведём в каталог.
  EmptyState(
    v-else-if="!cartStore.hasItems",
    :title="$t('marketplace.cart.emptyTitle')",
    :body="$t('marketplace.cart.emptyBody')"
  )
    template(#icon)
      q-icon(name="shopping_cart", size="48px")
    template(#actions)
      BaseButton(variant="primary", @click="goToCatalog") {{ $t('marketplace.cart.toCatalogButton') }}

  .row.q-col-gutter-md(v-else-if="cartStore.hasItems")
    //- Левая колонка: позиции корзины.
    .col-12.col-md-8
      BaseCard.mp-cart__items
        .mp-cart__line(v-for="it in cartStore.items", :key="it.id")
          .mp-cart__thumb(role="button", tabindex="0", @click="goToDetail(it.offer_id)", @keyup.enter="goToDetail(it.offer_id)")
            q-img(v-if="it.image_url", :src="it.image_url", ratio="1")
            .mp-cart__thumb-empty(v-else)
              q-icon(name="image", size="22px")
          .mp-cart__info
            .mp-cart__name(role="button", tabindex="0", @click="goToDetail(it.offer_id)", @keyup.enter="goToDetail(it.offer_id)") {{ it.product_name }}
            .mp-cart__unit {{ moneyWithFee(it.price_per_unit) }} {{ symbol }} / {{ saleUnitLabel(it) }}
            BaseChip.mp-cart__warn(
              v-if="it.available_on_current_ku === false",
              variant="warn",
              size="sm"
            ) {{ blockerLabel(it) }}
          .mp-cart__qty
            BaseButton(
              variant="ghost",
              icon-only,
              size="sm",
              :aria-label="$t('marketplace.cart.decreaseQtyAriaLabel')",
              :disabled="it.quantity <= stepFor(it) || cartStore.mutating",
              @click="changeQty(it, it.quantity - stepFor(it))"
            )
              template(#icon-left)
                q-icon(name="remove")
            //- Inline-ввод: не стандартный outlined-input, а часть степпера —
            //- правка цифр прямо в числе, кламп к остатку на предложении. Что
            //- считается штукой (упаковка, литр), написано строкой выше, у цены:
            //- вторая такая же подпись под числом только загромождала строку.
            input.mp-cart__qty-input(
              type="text",
              inputmode="numeric",
              :value="it.quantity",
              :disabled="cartStore.mutating",
              :aria-label="$t('marketplace.cart.qtyAriaLabel')",
              @change="onQtyInput(it, $event)",
              @keyup.enter="blurOnEnter"
            )
            BaseButton(
              variant="ghost",
              icon-only,
              size="sm",
              :aria-label="$t('marketplace.cart.increaseQtyAriaLabel')",
              :disabled="cartStore.mutating || atMax(it)",
              @click="changeQty(it, it.quantity + stepFor(it))"
            )
              template(#icon-left)
                q-icon(name="add")
          .mp-cart__sum {{ moneyWithFee(it.line_total) }} {{ symbol }}
          BaseButton.mp-cart__del(
            variant="ghost",
            icon-only,
            size="sm",
            :aria-label="$t('marketplace.cart.removeItemAriaLabel')",
            :disabled="cartStore.mutating",
            @click="onRemove(it.offer_id, it.package_id ?? null)"
          )
            template(#icon-left)
              q-icon(name="delete_outline")

    //- Правая колонка: липкая сводка заказа.
    .col-12.col-md-4
      //- Зоны сводки: что в заказе (заголовок и мета) → из чего складывается
      //- сумма (строки) → сколько всего (итог) → действие. Сумма всегда целиком
      //- в одну строку у правого края, длинная подпись переносится сама.
      BaseCard.mp-cart__summary
        .mp-cart__summary-title {{ $t('marketplace.cart.summaryTitle') }}
        .mp-cart__summary-meta {{ $t('marketplace.cart.summaryMeta', { positions: cartStore.positionsCount, units: cartStore.totalQuantity }) }}
        .mp-cart__summary-lines
          .mp-cart__summary-line
            .mp-cart__summary-label {{ $t('marketplace.cart.costLabel') }}
            .mp-cart__summary-val {{ money(cartStore.totalCost) }}&nbsp;{{ symbol }}
          .mp-cart__summary-line(v-if="feePercent > 0")
            .mp-cart__summary-label
              | {{ $t('marketplace.cart.feeLabel') }}
              //- Процент не показывается (решение владельца 19.11.2026).
              .mp-cart__summary-note {{ $t('marketplace.cart.feeNote') }}
            .mp-cart__summary-val {{ money(feeAmount) }}&nbsp;{{ symbol }}
        .mp-cart__summary-total
          .mp-cart__summary-label {{ $t('marketplace.cart.totalLabel') }}
          .mp-cart__summary-val {{ money(totalWithFee) }}&nbsp;{{ symbol }}
        BaseButton.mp-cart__checkout(
          variant="primary",
          :loading="cartStore.checkingOut",
          :disabled="cartStore.mutating",
          @click="onCheckout"
        ) {{ $t('marketplace.cart.checkoutButton') }}
        BaseButton.mp-cart__clear(
          variant="ghost",
          size="sm",
          :disabled="cartStore.mutating || cartStore.checkingOut",
          @click="onClear"
        ) {{ $t('marketplace.cart.clearCartButton') }}

  //- Не хватило средств — предлагаем внести взнос не отходя от корзины;
  //- позиции остаются на месте, оформление можно повторить сразу.
  BaseDialog(v-model="insufficientOpen", :title="$t('marketplace.cart.insufficientTitle')", size="sm")
    .mp-cart__insufficient
      p.mp-cart__insufficient-text {{ insufficientMessage }}
      p.mp-cart__insufficient-hint
        | {{ $t('marketplace.cart.topUpHint') }}
    template(#footer)
      BaseButton(variant="ghost", @click="insufficientOpen = false") {{ $t('common.action.close') }}
      DepositButton
</template>

<style scoped lang="scss">
.mp-cart {
  padding: var(--p-6, 24px);
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);

  // ── Скелетон первичной загрузки (повторяет форму строки позиции) ──────
  &__skel-line {
    display: flex;
    align-items: center;
    gap: var(--p-3, 12px);
    padding: var(--p-3, 12px) 0;

    &:not(:first-child) {
      border-top: 1px solid var(--p-line);
    }
  }
  &__skel-thumb {
    width: 56px;
    height: 56px;
    flex-shrink: 0;
    border-radius: var(--p-r-md, 12px);
  }
  &__skel-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--p-2, 8px);
  }
  &__skel-l1 {
    width: 60%;
  }
  &__skel-l2 {
    width: 35%;
  }
  &__skel-sum {
    width: 90px;
    flex-shrink: 0;
  }

  // ── Позиции ─────────────────────────────────────────────────────────
  &__line {
    display: flex;
    align-items: center;
    gap: var(--p-3, 12px);
    padding: var(--p-3, 12px) 0;

    &:not(:first-child) {
      border-top: 1px solid var(--p-line);
    }
  }

  &__thumb {
    width: 56px;
    height: 56px;
    flex-shrink: 0;
    border-radius: var(--p-r-md, 12px);
    overflow: hidden;
    background: var(--p-surface-2);
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--p-primary);
      outline-offset: 2px;
    }
  }

  &__thumb-empty {
    width: 100%;
    height: 100%;
    display: grid;
    place-items: center;
    color: var(--p-ink-3);
  }

  &__info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  &__name {
    font-weight: 600;
    color: var(--p-ink);
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
    width: fit-content;

    &:hover {
      color: var(--p-primary);
    }

    &:focus-visible {
      outline: 2px solid var(--p-primary);
      outline-offset: 2px;
      border-radius: var(--p-r-sm, 8px);
    }
  }

  &__unit {
    font-size: var(--p-fs-body-sm);
    color: var(--p-ink-2);
  }

  &__warn {
    align-self: flex-start;
    margin-top: var(--p-1, 4px);
  }

  // Степпер количества — один собранный элемент в рамке: минус, число, плюс.
  // Раньше это были три отдельные кнопки, разъезжавшиеся по ширине строки.
  &__qty {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    border: 1px solid var(--p-line);
    border-radius: var(--p-r-pill, 999px);
    padding: 2px;
  }

  // Поле прямого ввода — без рамок/фона, выглядит как число степпера, но
  // редактируемое. Так не «прыгает» и не ломает строку, как outlined-input.
  &__qty-input {
    width: 44px;
    border: none;
    background: transparent;
    text-align: center;
    font: inherit;
    font-weight: 600;
    color: var(--p-ink);
    font-variant-numeric: tabular-nums;
    padding: 0;
    -moz-appearance: textfield;

    &:focus {
      outline: none;
      color: var(--p-primary);
    }

    &:disabled {
      color: var(--p-ink-2);
    }
  }

  &__sum {
    width: 110px;
    text-align: right;
    font-weight: 600;
    color: var(--p-ink);
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }

  &__del {
    flex-shrink: 0;
  }

  // ── Сводка (правая колонка) ─────────────────────────────────────────
  &__summary {
    position: sticky;
    top: var(--p-6, 24px);
  }

  &__summary-title {
    font-size: var(--p-fs-h2);
    font-weight: 700;
    letter-spacing: var(--p-ls-h2);
    color: var(--p-ink);
  }

  &__summary-meta {
    margin-top: var(--p-1, 4px);
    font-size: var(--p-fs-body-sm, 13px);
    color: var(--p-ink-3);
    font-variant-numeric: tabular-nums;
  }

  &__summary-lines {
    display: flex;
    flex-direction: column;
    gap: var(--p-3, 12px);
    margin-top: var(--p-5, 20px);
  }

  // Подпись слева переносится, сумма справа — никогда: она целиком в одной
  // строке и не сжимается, поэтому «30 / RUB» по двум строкам не бывает.
  &__summary-line {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--p-4, 16px);
  }

  &__summary-label {
    min-width: 0;
    color: var(--p-ink-2);
  }

  &__summary-note {
    margin-top: 2px;
    font-size: var(--p-fs-body-sm, 13px);
    color: var(--p-ink-3);
  }

  &__summary-val {
    flex: 0 0 auto;
    white-space: nowrap;
    color: var(--p-ink);
    font-variant-numeric: tabular-nums;
  }

  &__summary-total {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--p-4, 16px);
    margin-top: var(--p-4, 16px);
    padding-top: var(--p-4, 16px);
    border-top: 1px solid var(--p-line);

    .mp-cart__summary-label {
      font-weight: 600;
      color: var(--p-ink);
    }

    .mp-cart__summary-val {
      font-size: var(--p-fs-h2);
      font-weight: 700;
      letter-spacing: var(--p-ls-h2);
    }
  }

  &__checkout {
    width: 100%;
    margin-top: var(--p-4, 16px);
  }

  &__insufficient {
    display: flex;
    flex-direction: column;
    gap: var(--p-2, 8px);
  }

  &__insufficient-text {
    margin: 0;
    color: var(--p-ink);
  }

  &__insufficient-hint {
    margin: 0;
    color: var(--p-ink-2);
    font-size: var(--p-fs-body-sm, 13px);
    line-height: var(--p-lh-body-sm, 1.5);
  }

  &__clear {
    width: 100%;
    margin-top: var(--p-2, 8px);
  }

  @media (max-width: 768px) {
    // Узкий экран: верхний ряд — снимок, название и цена во всю ширину;
    // нижний — степпер слева, сумма и удаление справа. Одной строкой это не
    // помещается: название с ценой сжимались в колонку шириной в слово.
    &__line {
      display: grid;
      grid-template-columns: 64px minmax(0, 1fr) auto;
      grid-template-areas:
        'thumb info info'
        'qty   sum  del';
      align-items: start;
      gap: var(--p-3, 12px);
      padding: var(--p-4, 16px) 0;
    }

    &__thumb {
      grid-area: thumb;
      width: 64px;
      height: 64px;
    }

    &__info {
      grid-area: info;
      align-self: center;
    }

    // Удаление уехало в нижний ряд, к сумме: в верхнем оно отнимало ширину у
    // названия и цены, и «упак. 0,5 л, пластик» переносилось на вторую строку
    // из-за кнопки, которая нужна раз в жизни позиции.
    &__del {
      grid-area: del;
      align-self: center;
      justify-self: end;
    }

    &__qty {
      grid-area: qty;
      justify-self: start;
    }

    // Сумма позиции — на одной линии со степпером и тем же кеглем, что итог
    // заказа: это главное число строки.
    &__sum {
      grid-area: sum;
      width: auto;
      align-self: center;
      text-align: right;
      font-size: var(--p-fs-h3, 18px);
    }

    &__summary {
      position: static;
    }
  }
}
</style>
