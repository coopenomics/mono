<template lang="pug">
//- Под карточками кошельков (решение владельца 04.11.2026): «В обработке» —
//- что ещё не исполнено: заявки до решения совета, выплаты у кассира,
//- неоплаченные пополнения. История движений — по кошельку, в правой панели по
//- нажатию на его карточку (09.12.2026). Строка открывает
//- справа сумму, ход процесса и реквизиты неоплаченного взноса. Документов
//- процесса в панели нет (решение владельца 05.11.2026): свои документы
//- пайщик смотрит в разделе «Документы», где отбор по владельцу.
.wallet-activity
  section.wallet-activity__section(v-if='pending.length')
    .wallet-activity__title {{ $t('wallet.walletActivity.pendingTitle') }}
    BaseTable(
      :columns='pendingColumns',
      :rows='pending',
      row-key='hash',
      min-width='640px',
      clickable-rows,
      @row-click='openPending'
    )
      template(#cell-created='{ row }')
        span.t-mono {{ formatDateToLocalTimezone(row.created_at, 'DD.MM.YYYY HH:mm') }}
      template(#cell-quantity='{ row }')
        span.t-mono {{ formatAsset2Digits(row.quantity) }}
      template(#cell-title='{ row }')
        .wallet-activity__operation
          span {{ row.title }}
          span.wallet-activity__meta(v-if='orderMeta(row)') {{ orderMeta(row) }}
      template(#cell-destination='{ row }')
        | {{ destinationOf(row.payment_method_id) }}
      template(#cell-state='{ row }')
        BaseBadge(:variant='STATE_VARIANTS[row.state]') {{ $t(`wallet.walletActivity.state.${row.state}`) }}

  //- История движений — по одному кошельку, в правой панели: её открывает
  //- нажатие на карточку кошелька (слово владельца 09.12.2026). Строка истории
  //- открывает подробности второй панелью поверх.
  DetailsDrawer(v-model='historyOpen', :title='$t("wallet.walletActivity.historyTitle")', :width='520')
    //- Шапка — сам кошелёк: название, назначение, крупный остаток и спокойная
    //- подпись под числом (канон DetailsDrawer: без капс-eyebrow над суммой).
    .wallet-history__head(v-if='walletHistoryHead')
      .wallet-history__name {{ walletHistoryHead.title }}
      .wallet-history__desc(v-if='walletHistoryHead.subtitle') {{ walletHistoryHead.subtitle }}
      .wallet-history__balance-block
        .wallet-history__balance
          | {{ walletHistoryHead.balance }}
          span.wallet-history__ccy {{ walletHistoryHead.symbol }}
        .wallet-history__balance-label {{ $t('wallet.walletActivity.balanceLabel') }}

    .wallet-history__section-title {{ $t('wallet.walletActivity.historyListTitle') }}
    .wallet-history__list(v-if='historyFirstLoad')
      .wallet-history__item(v-for='n in 4', :key='n')
        .wallet-history__main
          span.skel.skel--text.wallet-history__skel
          span.skel.skel--text.wallet-history__skel--short
    .wallet-history__list(v-else-if='movements.length')
      button.wallet-history__item(
        v-for='row in movements',
        :key='row.global_sequence',
        type='button',
        @click='openMovement(row)'
      )
        .wallet-history__main
          .wallet-history__op {{ row.operation_name }}
          .wallet-history__date {{ formatDateToLocalTimezone(row.created_at, 'DD.MM.YYYY HH:mm') }}
        .wallet-history__sum(:class='`wallet-history__sum--${String(row.direction).toLowerCase()}`')
          q-icon(v-if='isMove(row)', name='swap_horiz', size='16px')
          | {{ signed(row) }}
        q-icon.wallet-history__chevron(name='chevron_right', size='18px')

    EmptyState(
      v-else,
      :title='$t("wallet.walletActivity.emptyTitle")',
      :body='$t("wallet.walletActivity.emptyBody")'
    )
      template(#icon)
        q-icon(name='receipt_long', size='48px')

    .wallet-activity__more(v-if='hasMore')
      BaseButton(variant='secondary', size='sm', :loading='loading', @click='loadMore') {{ $t('wallet.walletActivity.showMore') }}

  //- Пайщику — сумма, состояние и ход процесса. Процесс с сервера не
  //- запрашивается: шаги строятся из состояния заявки, поэтому документы одной
  //- стороны процесса не могут открыться другой (решение владельца 05.11.2026).
  DetailsDrawer(v-model='drawerOpen', :title='drawerTitle', :width='520')
    template(v-if='drawer')
      //- Название операции бывает длинным — строкой в теле с переносом, а не в
      //- однострочной шапке панели, где оно обрезалось бы многоточием.
      .wallet-activity__drawer-heading(v-if='drawer.heading') {{ drawer.heading }}
      .wallet-activity__drawer-amount
        .wallet-activity__drawer-sum(:class='drawer.tone ? `wallet-history__sum--${drawer.tone}` : ""') {{ drawer.amount }}
        .t-meta {{ drawer.effect || drawer.amountLabel }}
        BaseBadge.wallet-activity__drawer-badge(v-if='drawer.state', :variant='STATE_VARIANTS[drawer.state]') {{ $t(`wallet.walletActivity.state.${drawer.state}`) }}
      .wallet-activity__drawer-group
        DataRow(align='spread', :label='$t("wallet.walletActivity.column.date")', :value='formatDateToLocalTimezone(drawer.at, "DD.MM.YYYY HH:mm")')
        DataRow(v-if='drawer.meta', align='spread', :label='$t("wallet.walletActivity.orderLabel")', :value='drawer.meta')

        DataRow(v-if='drawer.destination', align='spread', :label='$t("wallet.walletActivity.column.destination")', :value='drawer.destination')
      //- Маршрут движения: две плашки «Откуда» и «Куда» с понятным названием
      //- кошелька, чей он и что в нём лежит (решение владельца 06.11.2026).
      .wallet-activity__route(v-if='drawer.route')
        template(v-for='(end, index) in drawer.route', :key='end.side')
          .wallet-activity__route-arrow(v-if='index > 0')
            q-icon(name='south', size='18px')
          .wallet-activity__route-item
            q-icon.wallet-activity__route-icon(:name='end.icon', size='20px')
            .wallet-activity__route-body
              .wallet-activity__route-label {{ end.side === 'from' ? $t('wallet.walletActivity.fromLabel') : $t('wallet.walletActivity.toLabel') }} · {{ end.owner }}
              .wallet-activity__route-title {{ end.title }}
              .wallet-activity__route-desc {{ end.description }}
      .wallet-activity__drawer-block(v-if='drawer.steps')
        .wallet-activity__drawer-subtitle {{ $t('wallet.walletActivity.stepsTitle') }}
        VerticalStepper(:steps='drawer.steps.items', :active-key='drawer.steps.active', :completed='drawer.steps.completed')
      //- Неоплаченный взнос: те же реквизиты и код для оплаты, что при пополнении.
      .wallet-activity__drawer-block(v-if='drawer.paymentOrder')
        .wallet-activity__drawer-subtitle {{ $t('wallet.walletActivity.payTitle') }}
        PayWithProvider(:payment-order='drawer.paymentOrder')
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Ledger2, Ledger2Contract, SovietContract } from 'cooptypes';
import { Zeus } from '@coopenomics/sdk';
import { FailAlert } from 'src/shared/api';
import { liveTable, useLiveReload } from 'src/shared/lib/realtime';
import { formatAsset2Digits } from 'src/shared/lib/utils';
import { formatDateToLocalTimezone } from 'src/shared/lib/utils/dates/timezone';
import { BaseBadge, BaseButton, BaseTable, EmptyState } from '@coopenomics/ui-kit';
import type { BaseBadgeVariant, BaseTableColumn } from '@coopenomics/ui-kit';
import { DataRow, DetailsDrawer, VerticalStepper } from 'src/shared/ui/domain';
import type { StepperStep } from 'src/shared/ui/domain/VerticalStepper/VerticalStepper.types';
import { PayWithProvider } from 'src/shared/ui/PayWithProvider';
import { api as paymentApi } from 'src/entities/Payment/api';
import type { IPayment } from 'src/entities/Payment/model';
import { useSystemStore } from 'src/entities/System/model';
import { useSessionStore } from 'src/entities/Session';
import {
  loadMyPendingPayouts,
  loadMyWalletMovements,
  paymentMethodLabel,
  useWalletStore,
  closeWalletHistory,
  walletHistoryHead,
  walletMovementsFilter,
  type IWalletMovement,
  type IWalletPendingItem,
} from 'src/entities/Wallet';
import { t, te } from 'src/shared/i18n';

const PAGE = 20;

/** Шаги процесса заявки по виду платежа — ход процесса без документов. */
const PENDING_STEPS: Partial<Record<string, string[]>> = {
  [Zeus.PaymentType.WITHDRAWAL]: ['submitted', 'council', 'cashier', 'paid'],
  [Zeus.PaymentType.AID]: ['submitted', 'council', 'cashier', 'paid'],
  [Zeus.PaymentType.PAYMENT]: ['accepted', 'cashier', 'paid'],
  [Zeus.PaymentType.DEPOSIT]: ['pay', 'confirm', 'credited'],
};
/** Текущий шаг по состоянию заявки. */
const ACTIVE_STEP: Record<string, string> = {
  [Zeus.WalletPendingState.COUNCIL_REVIEW]: 'council',
  [Zeus.WalletPendingState.AWAITING_CASHIER]: 'cashier',
  [Zeus.WalletPendingState.AWAITING_PAYMENT]: 'pay',
};

const STATE_VARIANTS: Record<string, BaseBadgeVariant> = {
  [Zeus.WalletPendingState.COUNCIL_REVIEW]: 'info',
  [Zeus.WalletPendingState.AWAITING_CASHIER]: 'warn',
  [Zeus.WalletPendingState.AWAITING_PAYMENT]: 'neutral',
};

const { info } = useSystemStore();
const session = useSessionStore();
const walletStore = useWalletStore();

const loading = ref(false);
/** Первая страница истории открытого кошелька ещё загружается: каркас ленты. Дочитка по ленте — без каркаса. */
const historyFirstLoad = ref(false);
const movements = ref<IWalletMovement[]>([]);
const page = ref(1);
const totalPages = ref(0);
const hasMore = computed(() => page.value < totalPages.value);
const pending = ref<IWalletPendingItem[]>([]);

/** Панель истории открыта, пока выбран кошелёк; закрытие панели снимает выбор. */
const historyOpen = computed({
  get: () => walletMovementsFilter.value !== null,
  set: (open: boolean) => {
    if (!open) closeWalletHistory();
  },
});

// Сумма фиксированных колонок оставляет «Назначению» место в таблице на
// окне 1120px с меню: при 150/200/200 содержимое колонки сжималось в столбик.
const pendingColumns = computed<BaseTableColumn<IWalletPendingItem>[]>(() => [
  { key: 'created', label: t('wallet.walletActivity.column.date'), width: '160px', nowrap: true },
  { key: 'title', label: t('wallet.walletActivity.column.kind'), field: 'title' },
  { key: 'quantity', label: t('wallet.walletActivity.column.amount'), width: '120px', numeric: true },
  { key: 'destination', label: t('wallet.walletActivity.column.destination'), width: '120px' },
  { key: 'state', label: t('wallet.walletActivity.column.state'), width: '155px', nowrap: true },
]);


/** Сумма со знаком относительно кошельков пайщика; перенос и шаг процесса — без знака. */
function signed(row: IWalletMovement): string {
  const amount = formatAsset2Digits(row.quantity);
  if (row.direction === Zeus.WalletMovementDirection.IN) return `+${amount}`;
  if (row.direction === Zeus.WalletMovementDirection.OUT) return `−${amount}`;
  return amount;
}

function isMove(row: IWalletMovement): boolean {
  return row.direction === Zeus.WalletMovementDirection.MOVE;
}

/** Конец маршрута движения в панели: значок, чей кошелёк, название и пояснение. */
interface RouteEnd {
  side: 'from' | 'to';
  icon: string;
  owner: string;
  title: string;
  description: string;
}

/**
 * Кошелёк по коду: короткое название и пояснение из словаря стола; кошелька
 * нет в словаре — название из реестра учёта. Без кошелька — поступление
 * извне (источник) или передача пайщику за пределы учёта (получатель).
 */
function routeEnd(side: 'from' | 'to', wallet: string | null | undefined): RouteEnd {
  if (!wallet) {
    const key = side === 'from' ? 'external' : 'outside';
    return {
      side,
      icon: side === 'from' ? 'login' : 'logout',
      owner: t('wallet.walletActivity.route.cooperativeBadge'),
      title: t(`wallet.walletActivity.route.${key}Title`),
      description: t(`wallet.walletActivity.route.${key}Description`),
    };
  }
  // enum-literal: WalletKind — объединение строк из реестра кошельков контракта (cooptypes), опечатку ловит TypeScript
  const member = Ledger2.getWalletKind(wallet) === 'USER_SHARED';
  // Ключ словаря пишется целиком в шаблонной строке: так проверка типов
  // словаря узнаёт раздел `wallet.` и принимает ключ.
  const slug = wallet.replace(/\./g, '_');
  const known = te(`wallet.walletActivity.wallets.${slug}.title`);
  return {
    side,
    icon: member ? 'account_balance_wallet' : 'account_balance',
    owner: member ? t('wallet.walletActivity.route.memberBadge') : t('wallet.walletActivity.route.cooperativeBadge'),
    title: known ? t(`wallet.walletActivity.wallets.${slug}.title`) : (Ledger2.getWalletHumanName(wallet) ?? wallet),
    description: known ? t(`wallet.walletActivity.wallets.${slug}.description`) : '',
  };
}

function routeOf(row: IWalletMovement): RouteEnd[] {
  const meta = Ledger2.getOperationMeta(row.operation_code);
  if (!meta) return [];
  return [routeEnd('from', meta.wallet_from), routeEnd('to', meta.wallet_to)];
}

/** Подпись под суммой: что произошло с деньгами пайщика. */
function effectOf(row: IWalletMovement): string {
  switch (row.direction) {
    case Zeus.WalletMovementDirection.IN:
      return t('wallet.walletActivity.effect.in');
    case Zeus.WalletMovementDirection.MOVE:
      return t('wallet.walletActivity.effect.move');
    case Zeus.WalletMovementDirection.OUT:
      if (row.to_cooperative) return t('wallet.walletActivity.effect.toCooperative');
      return row.to_title ? t('wallet.walletActivity.effect.out') : t('wallet.walletActivity.effect.payout');
    default:
      return t('wallet.walletActivity.effect.process');
  }
}

function destinationOf(methodId: string | null | undefined): string {
  // Идентификатор реквизитов на столе объявлен числом, сервер отдаёт строку.
  const method = methodId ? walletStore.methods.find((m) => String(m.method_id) === methodId) : undefined;
  return method ? paymentMethodLabel(method) : '—';
}

/** Выплата за имущество идёт по хэшу заказа — номер заказа объясняет, за что она. */
function orderMeta(row: IWalletPendingItem): string {
  return row.type === Zeus.PaymentType.PAYMENT ? t('wallet.walletActivity.orderMeta', { number: row.hash.slice(0, 8) }) : '';
}

function stepsOf(row: IWalletPendingItem): DrawerSteps | undefined {
  const keys = PENDING_STEPS[row.type];
  const active = ACTIVE_STEP[row.state];
  if (!keys || !active || !keys.includes(active)) return undefined;
  const items: StepperStep[] = keys.map((key) => ({ key, label: t(`wallet.walletActivity.step.${key}`) }));
  return { items, active, completed: keys.slice(0, keys.indexOf(active)) };
}

// Панель строки: сводка для пайщика, ход процесса, реквизиты неоплаченного взноса.
interface DrawerSteps {
  items: StepperStep[];
  active: string;
  completed: string[];
}
interface DrawerView {
  hash: string;
  title: string;
  heading?: string;
  steps?: DrawerSteps;
  meta?: string;
  paymentOrder?: IPayment | null;
  amountLabel: string;
  amount: string;
  at: unknown;
  state?: string;
  effect?: string;
  route?: RouteEnd[];
  destination?: string | null;
  /** Направление движения — цвет суммы, как в ленте кошелька. */
  tone?: string;
}
const drawer = ref<DrawerView | null>(null);
const drawerOpen = computed({
  get: () => drawer.value !== null,
  set: (open: boolean) => {
    if (!open) drawer.value = null;
  },
});
const drawerTitle = computed(() => drawer.value?.title ?? '');

function openMovement(row: IWalletMovement): void {
  drawer.value = {
    hash: (row.process_hash ?? row.global_sequence).toLowerCase(),
    title: t('wallet.walletActivity.movementDrawerTitle'),
    heading: row.operation_name,
    amountLabel: t('wallet.walletActivity.column.amount'),
    amount: signed(row),
    effect: effectOf(row),
    at: row.created_at,
    route: routeOf(row),
    tone: String(row.direction).toLowerCase(),
  };
}

function openPending(row: IWalletPendingItem): void {
  const unpaidDeposit = row.type === Zeus.PaymentType.DEPOSIT && row.state === Zeus.WalletPendingState.AWAITING_PAYMENT;
  drawer.value = {
    hash: row.hash.toLowerCase(),
    title: row.title,
    steps: stepsOf(row),
    meta: orderMeta(row) || undefined,
    amountLabel: t('wallet.walletActivity.column.amount'),
    amount: formatAsset2Digits(row.quantity),
    at: row.created_at,
    state: row.state,
    // У пополнения реквизиты получателя — кооператива, их показывает блок оплаты.
    destination: row.type === Zeus.PaymentType.DEPOSIT ? null : destinationOf(row.payment_method_id),
  };
  if (unpaidDeposit) void loadPaymentOrder(row.hash);
}

/** Платёж неоплаченного взноса — реквизиты и код для оплаты, как в окне пополнения. */
async function loadPaymentOrder(hash: string): Promise<void> {
  const username = session.username;
  if (!username) return;
  try {
    const result = await paymentApi.loadPayments({ username, hash }, { page: 1, limit: 1, sortOrder: 'DESC' });
    const order = result.items[0] ?? null;
    if (drawer.value && drawer.value.hash === hash.toLowerCase()) drawer.value.paymentOrder = order;
  } catch (e) {
    FailAlert(e);
  }
}

async function loadPage(next: number): Promise<void> {
  const username = session.username;
  const wallet = walletMovementsFilter.value;
  if (!username || !wallet) return;
  loading.value = true;
  try {
    const result = await loadMyWalletMovements({
      coopname: info.coopname,
      username,
      wallet_name: wallet,
      page: next,
      limit: PAGE,
    });
    // Пока грузилось, пайщик мог открыть другой кошелёк — чужой ответ не показываем.
    if (walletMovementsFilter.value !== wallet) return;
    movements.value = next === 1 ? result.items : [...movements.value, ...result.items];
    historyFirstLoad.value = false;
    page.value = result.currentPage;
    totalPages.value = result.totalPages;
  } catch (e) {
    FailAlert(e);
  } finally {
    loading.value = false;
  }
}

async function loadPending(): Promise<void> {
  const username = session.username;
  if (!username) return;
  try {
    pending.value = await loadMyPendingPayouts({ coopname: info.coopname, username });
  } catch (e) {
    FailAlert(e);
  }
}

async function reload(): Promise<void> {
  await Promise.all([loadPage(1), loadPending()]);
}

function loadMore(): void {
  void loadPage(page.value + 1);
}

// Открыт другой кошелёк — прежняя история не показывается, пока грузится новая.
watch(walletMovementsFilter, () => {
  movements.value = [];
  historyFirstLoad.value = walletMovementsFilter.value !== null;
  page.value = 1;
  totalPages.value = 0;
  void loadPage(1);
});
watch(() => session.username, (username) => username && void reload(), { immediate: true });

// История живёт по ленте: остатки кошельков пайщика, решения совета, платежи.
useLiveReload(
  [
    liveTable(Ledger2Contract, Ledger2Contract.Tables.UserWallets),
    liveTable(SovietContract, SovietContract.Tables.Decisions),
    { code: 'core', table: 'payments' },
  ],
  reload
);
</script>

<style scoped lang="scss">
.wallet-history__head {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
  padding-bottom: var(--p-5);
  margin-bottom: var(--p-5);
  border-bottom: 1px solid var(--p-line);
}

.wallet-history__name {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  line-height: var(--p-lh-h3);
  color: var(--p-ink);
}

.wallet-history__desc {
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
}

.wallet-history__balance-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: var(--p-4);
}

.wallet-history__balance {
  font-size: var(--p-fs-h1);
  font-weight: 600;
  line-height: var(--p-lh-h1);
  letter-spacing: -0.018em;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.wallet-history__balance-label {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
}

.wallet-history__ccy {
  margin-left: var(--p-2);
  font-size: var(--p-fs-h2);
  font-weight: 500;
  color: var(--p-ink-3);
}

.wallet-history__section-title {
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink-2);
  margin-bottom: var(--p-2);
}

.wallet-history__list {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--p-line);
}

.wallet-history__item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--p-3);
  width: 100%;
  padding: var(--p-3) var(--p-2);
  border: 0;
  border-bottom: 1px solid var(--p-line);
  border-radius: var(--p-r-xs);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background var(--p-dur-base);
}

.wallet-history__item:hover {
  background: var(--p-surface-2);
}

.wallet-history__item:focus-visible {
  outline: none;
  box-shadow: var(--p-focus-ring);
}

.wallet-history__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.wallet-history__op {
  color: var(--p-ink);
  font-weight: 500;
  line-height: var(--p-lh-body-sm);
}

.wallet-history__date {
  color: var(--p-ink-3);
  font-size: var(--p-fs-meta);
  font-variant-numeric: tabular-nums;
}

.wallet-history__sum {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--p-ink);
}

.wallet-history__sum--in {
  color: var(--p-pos);
}

.wallet-history__sum--process {
  color: var(--p-ink-3);
}

.wallet-history__chevron {
  color: var(--p-ink-3);
}

.wallet-history__skel {
  width: 70%;
}

.wallet-history__skel--short {
  width: 35%;
}

.wallet-activity {
  display: flex;
  flex-direction: column;
  gap: var(--p-6);
  margin-top: var(--p-6);
}

.wallet-activity__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.wallet-activity__title {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
}

.wallet-activity__operation {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.wallet-activity__meta {
  color: var(--p-ink-3);
  font-size: var(--p-fs-body-sm);
}

.wallet-activity__route {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--p-1);
  padding: var(--p-4) 0;
}

.wallet-activity__route-item {
  display: flex;
  align-items: flex-start;
  gap: var(--p-3);
  padding: var(--p-3) var(--p-4);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md);
  background: var(--p-surface);
  box-shadow: var(--p-shadow-card);
}

/* Значок кошелька — акцентом, одним цветом без плитки (канон значков). */
.wallet-activity__route-icon {
  color: var(--p-primary);
  margin-top: 2px;
}

.wallet-activity__route-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.wallet-activity__route-label {
  color: var(--p-ink-3);
  font-size: var(--p-fs-meta);
}

.wallet-activity__route-title {
  font-weight: 600;
  color: var(--p-ink);
}

.wallet-activity__route-desc {
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
}

.wallet-activity__route-arrow {
  display: flex;
  justify-content: center;
  color: var(--p-ink-3);
}

.wallet-activity__drawer-heading {
  margin-bottom: var(--p-4);
  font-size: var(--p-fs-h3);
  font-weight: 600;
  line-height: var(--p-lh-h3);
}
.wallet-activity__drawer-block {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  margin-top: var(--p-5);
}
.wallet-activity__drawer-subtitle {
  font-weight: 600;
}
.wallet-activity__drawer-amount {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.wallet-activity__drawer-sum {
  font-size: var(--p-fs-h1);
  font-weight: 600;
  line-height: var(--p-lh-h1);
  letter-spacing: -0.018em;
  color: var(--p-ink);
  font-variant-numeric: tabular-nums;
}

.wallet-activity__drawer-badge {
  align-self: flex-start;
}

.wallet-activity__drawer-group {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
  padding: var(--p-4) 0;
}

.wallet-activity__more {
  display: flex;
  justify-content: center;
}
</style>
