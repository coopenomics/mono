<template lang="pug">
.payments-widget
  //- Личный стол пайщика: выносим платежи, требующие его действия (отчёт по авансу
  //- или возврат неиспользованного остатка), заметным компактным блоком над реестром.
  .action-queue(v-if='hideActions && actionRequiredItems.length')
    .action-queue__head
      q-icon.action-queue__icon(name='assignment_late', size='18px')
      span.action-queue__title {{ $t('cooperative.listOfPaymentsWidget.actionRequiredTitle') }}
      BaseBadge(variant='warn') {{ actionRequiredItems.length }}
    .action-queue__list
      .action-queue__item(
        v-for='entry in actionRequiredItems',
        :key='entry.row.id',
        @click='openDrawer(entry.row)'
      )
        .action-queue__info
          .action-queue__label {{ paymentSubject(entry.row) || entry.row.type_label }}
          .action-queue__sub {{ entry.subtitle }} · {{ formatDateToHumanDateTime(entry.row.created_at) }}
        .action-queue__right
          span.action-queue__amount {{ amountLabel(entry.row) }}
          BaseButton(
            variant='primary',
            size='sm',
            @click.stop='openDrawer(entry.row)'
          ) {{ entry.buttonLabel }}

  template(v-if='firstLoad || items.length')
    //- Десктоп: канон-таблица BaseTable; клик по строке открывает правый DetailsDrawer.
    BaseTable.pmt-desktop(
      :columns='columns',
      :rows='items',
      row-key='id',
      :loading='firstLoad',
      :skeleton-rows='6',
      clickable-rows,
      server-sort,
      :sort-by='sortState.sortBy || undefined',
      :descending='sortState.sortDir === "desc"',
      :min-width='hideActions ? "680px" : "780px"',
      @row-click='openDrawer',
      @sort='onTableSort'
    )
      template(#cell-username='{ row }')
        .cell-person-row
          Avatar(
            :name='getShortNameFromCertificate(row.username_certificate) || row.username',
            size='sm'
          )
          span.cell-name {{ getShortNameFromCertificate(row.username_certificate) || row.username }}

      template(#cell-created_at='{ row }')
        span.cell-date {{ formatDateToHumanDateTime(row.created_at) }}

      template(#cell-quantity='{ row }')
        span.dir(:class='isIncoming(displayDirection(row)) ? "dir--in" : "dir--out"')
          q-icon.q-mr-xs(:name='getDirectionIcon(displayDirection(row))', size='16px')
          span.dir__amount {{ amountLabel(row) }}
          q-tooltip {{ directionLabel(row) }} · {{ directionHint(row) }}

      template(#cell-type='{ row }')
        .cell-type
          .cell-type__main {{ row.type_label }}
          .cell-type__sub(v-if='paymentSubject(row)') {{ paymentSubject(row) }}

      template(#cell-status='{ row }')
        .cell-status
          BaseBadge(:variant='getStatusVariant(row.status)') {{ row.status_label }}
          BaseBadge(v-if='reportBadge(row)', :variant='reportBadge(row)?.variant') {{ reportBadge(row)?.label }}
          q-icon.proof-icon.proof-icon--ok(v-if='!hideActions && proofState(row) === "attached"', name='receipt_long', size='16px')
            q-tooltip {{ $t('cooperative.listOfPaymentsWidget.proofAttachedTooltip') }}
          q-icon.proof-icon.proof-icon--missing(v-else-if='!hideActions && proofState(row) === "missing"', name='receipt_long', size='16px')
            q-tooltip {{ $t('cooperative.listOfPaymentsWidget.proofMissingTooltip') }}

      template(#cell-actions='{ row }')
        //- Стол кассира/совета: быстрые кнопки подтверждения и отклонения прямо в строке.
        .cell-actions(v-if='!hideActions', @click.stop)
          template(v-if='canCashierAct(row)')
            SetOrderPaidStatusButton(:id='row.id')
            SetOrderRefundedStatusButton(v-if='!isNonDeclinablePayout(row.type)', :id='row.id')
          span.no-actions(v-else) —
        //- Личный стол пайщика: явная кнопка «Отчитаться» или «Оплатить» прямо в строке.
        .cell-actions(v-else, @click.stop)
          BaseButton(
            v-if='rowNeedsOwnReport(row)',
            variant='primary',
            size='sm',
            @click='openDrawer(row)'
          ) {{ $t('cooperative.listOfPaymentsWidget.reportActionLabel') }}
          BaseButton(
            v-else-if='rowNeedsOwnPayment(row)',
            variant='primary',
            size='sm',
            @click='openDrawer(row)'
          ) {{ $t('cooperative.listOfPaymentsWidget.payActionLabel') }}
          span.no-actions(v-else) —

      template(v-if='!firstLoad && items.length', #footer)
        .table-foot
          span {{ rangeLabel }}
          BaseButton(
            v-if='hasMore',
            variant='secondary',
            size='sm',
            :loading='onLoading',
            @click='loadMore'
          ) {{ $t('cooperative.listOfPaymentsWidget.loadMoreLabel') }}

    //- Мобайл (≤ 599px): компактные карточки, нажатие открывает тот же DetailsDrawer.
    .payments-cards.pmt-mobile
      template(v-if='firstLoad && !items.length')
        .pay-card.pay-card--skeleton(v-for='idx in 4', :key='`skel-${idx}`')
          .pay-card__row
            q-skeleton(type='text', width='45%')
            q-skeleton(type='rect', width='88px', height='22px')
          .pay-card__row
            q-skeleton(type='text', width='32%')
            q-skeleton(type='text', width='40%')
          .pay-card__row.pay-card__row--meta
            q-skeleton(type='text', width='28%')
            q-skeleton(type='text', width='30%')
      template(v-else)
        .pay-card(
          v-for='row in items',
          :key='row.id',
          :id='`pay-card-${row.id}`',
          @click='openDrawer(row)'
        )
          .pay-card__row
            span.pay-card__name {{ hideActions ? (paymentSubject(row) || row.type_label) : (getShortNameFromCertificate(row.username_certificate) || row.username) }}
            .cell-status
              BaseBadge(:variant='getStatusVariant(row.status)') {{ row.status_label }}
              BaseBadge(v-if='reportBadge(row)', :variant='reportBadge(row)?.variant') {{ reportBadge(row)?.label }}
          .pay-card__row
            span.pay-card__amount
              q-icon.q-mr-xs(
                :name='getDirectionIcon(displayDirection(row))',
                :class='isIncoming(displayDirection(row)) ? "dir--in" : "dir--out"',
                size='16px'
              )
              | {{ amountLabel(row) }}
            span.pay-card__type {{ row.type_label }}
          .pay-card__row.pay-card__row--meta
            span {{ directionLabel(row) }}
            span {{ formatDateToHumanDateTime(row.created_at) }}
          .pay-card__actions(v-if='!hideActions && canCashierAct(row)', @click.stop)
            SetOrderPaidStatusButton(:id='row.id')
            SetOrderRefundedStatusButton(v-if='!isNonDeclinablePayout(row.type)', :id='row.id')
          .pay-card__actions(v-else-if='hideActions && (rowNeedsOwnReport(row) || rowNeedsOwnPayment(row))', @click.stop)
            BaseButton(
              v-if='rowNeedsOwnReport(row)',
              variant='primary',
              size='sm',
              @click='openDrawer(row)'
            ) {{ $t('cooperative.listOfPaymentsWidget.reportActionLabel') }}
            BaseButton(
              v-else,
              variant='primary',
              size='sm',
              @click='openDrawer(row)'
            ) {{ $t('cooperative.listOfPaymentsWidget.payActionLabel') }}

        .table-foot
          span {{ rangeLabel }}
          BaseButton(
            v-if='hasMore',
            variant='secondary',
            size='sm',
            :loading='onLoading',
            @click='loadMore'
          ) {{ $t('cooperative.listOfPaymentsWidget.loadMoreLabel') }}

  EmptyState(
    v-else,
    :title='$t("cooperative.listOfPaymentsWidget.emptyTitle")',
    :body='$t("cooperative.listOfPaymentsWidget.emptyBody")'
  )
    template(#icon)
      q-icon(name='receipt_long', size='48px')

  //- Правая панель с подробностями платежа, отчётом по авансу и QR-кодом возврата.
  PaymentDetailsDrawer(
    v-model='drawerOpen',
    :payment='selectedPayment',
    :hide-actions='hideActions',
    :read-only='readOnly',
    :non-declinable='selectedPayment ? isNonDeclinablePayout(selectedPayment.type) : false',
    :payment-proof-hash='selectedPayment ? paymentProofHash(selectedPayment) : null',
    :expense-proof-ref='selectedPayment ? expenseProofRef(selectedPayment) : null',
    :advance-report-ref='selectedPayment ? advanceReportRef(selectedPayment) : null',
    :settlement-ref='selectedPayment ? settlementRef(selectedPayment) : null',
    :report-state='selectedPayment ? advanceReportState(selectedPayment) : ""',
    :reported-amount='selectedPayment ? advanceReportedAmount(selectedPayment) : ""',
    :report-badge='selectedPayment ? reportBadge(selectedPayment) : null',
    :related-settlement-payment='selectedSettlementPayment',
    @reported='onReported',
    @open-source='openSourcePayment',
    @open-payment='openPaymentById',
    @proof-uploaded='onProofUploaded'
  )
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Zeus } from '@coopenomics/sdk';
import { Avatar, BaseBadge, BaseButton, BaseTable, EmptyState } from '@coopenomics/ui-kit';
import type { BaseBadgeVariant, BaseTableColumn } from '@coopenomics/ui-kit';
import { FailAlert } from 'src/shared/api';
import { usePaymentStore } from 'src/entities/Payment/model';
import { useSessionStore } from 'src/entities/Session';
import { SetOrderPaidStatusButton } from 'src/features/Payment/SetStatus/ui/SetOrderPaidStatusButton';
import { SetOrderRefundedStatusButton } from 'src/features/Payment/SetStatus/ui/SetOrderRefundedStatusButton';
import { getShortNameFromCertificate } from 'src/shared/lib/utils/getNameFromCertificate';
import { formatDateToHumanDateTime } from 'src/shared/lib/utils/dates/formatDateToHumanDateTime';
import { formatAsset2Digits } from 'src/shared/lib/utils';
import {
  ExpenseReportState,
  reportStateLabel,
  reportStateVariant,
} from 'src/shared/lib/expenses';
import { isGostQrString, paymentStatusVariant } from 'src/shared/lib/payment';
import { useFirstLoad } from 'src/shared/lib/composables';
import { useLiveReload } from 'src/shared/lib/realtime';
import { t } from 'src/shared/i18n';
import PaymentDetailsDrawer, { type IPaymentRow } from './PaymentDetailsDrawer.vue';

const props = defineProps({
  username: {
    type: String,
    required: false,
    default: null,
  },
  hideActions: {
    type: Boolean,
    default: false,
  },
  // Реестр без права подтверждать оплату: платежи и документы об оплате
  // видны, кнопки подтверждения и загрузка документа скрыты.
  readOnly: {
    type: Boolean,
    default: false,
  },
});

const route = useRoute();
const paymentStore = usePaymentStore();
const session = useSessionStore();

const payments = computed(() => paymentStore.payments);
const items = computed<IPaymentRow[]>(
  () => (payments.value?.items ?? []) as unknown as IPaymentRow[],
);

const onLoading = ref(true);
const firstLoad = useFirstLoad(onLoading);

const getStatusVariant = paymentStatusVariant;

const isIncoming = (direction?: string | null): boolean =>
  direction === Zeus.PaymentDirection.INCOMING;

const displayDirection = (row: IPaymentRow): string | null | undefined => row.direction;

const directionLabel = (row: IPaymentRow): string =>
  isIncoming(displayDirection(row))
    ? t('cooperative.listOfPaymentsWidget.directionIncoming')
    : t('cooperative.listOfPaymentsWidget.directionOutgoing');

const directionHint = (row: IPaymentRow): string => {
  const incoming = isIncoming(displayDirection(row));
  return props.hideActions
    ? incoming
      ? t('cooperative.listOfPaymentsWidget.hintIncomingSelf')
      : t('cooperative.listOfPaymentsWidget.hintOutgoingSelf')
    : incoming
      ? t('cooperative.listOfPaymentsWidget.hintIncomingOther')
      : t('cooperative.listOfPaymentsWidget.hintOutgoingOther');
};

const amountLabel = (row: IPaymentRow): string =>
  formatAsset2Digits(`${row.quantity} ${row.symbol}`);

const paymentSubject = (row: IPaymentRow): string => {
  const data = row.blockchain_data as { description?: string } | null;
  return data?.description || '';
};

const isNonDeclinablePayout = (type?: string | null): boolean =>
  type === Zeus.PaymentType.REGISTRATION_REFUND ||
  type === Zeus.PaymentType.EXPENSE ||
  type === Zeus.PaymentType.AID;

const getDirectionIcon = (direction?: string | null): string =>
  isIncoming(direction) ? 'arrow_downward' : 'arrow_upward';

const canCashierAct = (row: IPaymentRow): boolean =>
  !props.readOnly &&
  [Zeus.PaymentStatus.EXPIRED, Zeus.PaymentStatus.PENDING, Zeus.PaymentStatus.FAILED].includes(
    row.status,
  );

const expenseProofRef = (
  row: IPaymentRow,
): { proposal_hash: string; item_hash: string } | null => {
  if (row.type !== Zeus.PaymentType.EXPENSE) return null;
  if (![Zeus.PaymentStatus.PAID, Zeus.PaymentStatus.COMPLETED].includes(row.status)) return null;
  const data = row.blockchain_data as { proposal_hash?: string; item_hash?: string } | null;
  if (!data?.proposal_hash || !data?.item_hash) return null;
  return { proposal_hash: data.proposal_hash, item_hash: data.item_hash };
};

const paymentProofHash = (row: IPaymentRow): string | null => {
  if (row.direction !== Zeus.PaymentDirection.OUTGOING) return null;
  if (![Zeus.PaymentStatus.PAID, Zeus.PaymentStatus.COMPLETED].includes(row.status)) return null;
  return row.hash ?? null;
};

const advanceReportRef = (
  row: IPaymentRow,
): { proposal_hash: string; item_hash: string } | null => {
  if (!props.hideActions) return null;
  if (row.username !== session.username) return null;
  return expenseProofRef(row);
};

const advanceReportState = (row: IPaymentRow): string =>
  (row.blockchain_data as { report_state?: string } | null)?.report_state ?? '';

const advanceReportedAmount = (row: IPaymentRow): string =>
  (row.blockchain_data as { reported_amount?: string } | null)?.reported_amount ?? '';

const settlementRef = (
  row: IPaymentRow,
): { proposal_hash: string; item_hash: string; isReturn: boolean; description: string } | null => {
  const isReturn = row.type === Zeus.PaymentType.EXPENSE_RETURN;
  const isOverspend = row.type === Zeus.PaymentType.EXPENSE_OVERSPEND;
  if (!isReturn && !isOverspend) return null;
  const data = row.blockchain_data as
    | { proposal_hash?: string; item_hash?: string; description?: string }
    | null;
  if (!data?.proposal_hash || !data?.item_hash) return null;
  return {
    proposal_hash: data.proposal_hash,
    item_hash: data.item_hash,
    isReturn,
    description: data.description ?? '',
  };
};

const reportBadge = (
  row: IPaymentRow,
): { label: string; variant: BaseBadgeVariant } | null => {
  if (!props.hideActions) return null;
  if (row.type !== Zeus.PaymentType.EXPENSE) return null;
  if (![Zeus.PaymentStatus.PAID, Zeus.PaymentStatus.COMPLETED].includes(row.status)) return null;
  const data = row.blockchain_data as { proposal_hash?: string; report_state?: string } | null;
  if (!data?.proposal_hash) return null;
  const state = (data.report_state as ExpenseReportState) || ExpenseReportState.AWAITING;
  if (state === ExpenseReportState.NOT_REQUIRED) return null;
  return { label: reportStateLabel(state), variant: reportStateVariant(state) };
};

// Требуется отчёт пайщика по выданному авансу.
const rowNeedsOwnReport = (row: IPaymentRow): boolean => {
  if (!advanceReportRef(row)) return false;
  const state = (advanceReportState(row) as ExpenseReportState) || ExpenseReportState.AWAITING;
  return state === ExpenseReportState.AWAITING;
};

// Ожидается оплата пайщиком по входящему платежу (возврат остатка аванса или ГОСТ-QR взнос).
// Для истёкших (EXPIRED) и упавших на проводке (FAILED) платежей кнопку оплаты не показываем,
// чтобы исключить повторную оплату уже отправленного или просроченного счёта.
const rowNeedsOwnPayment = (row: IPaymentRow): boolean => {
  if (!props.hideActions) return false;
  if (row.direction !== Zeus.PaymentDirection.INCOMING) return false;
  if (row.status !== Zeus.PaymentStatus.PENDING) return false;
  return (
    row.type === Zeus.PaymentType.EXPENSE_RETURN ||
    isGostQrString(row.payment_details?.data)
  );
};

// Верхний блок «Требуют вашего действия» на личном столе пайщика:
// собирает незакрытые отчёты по авансам и ожидающие возвраты остатка.
const actionRequiredItems = computed(() => {
  if (!props.hideActions) return [];
  const entries: Array<{ row: IPaymentRow; subtitle: string; buttonLabel: string }> = [];
  for (const row of items.value) {
    if (rowNeedsOwnReport(row)) {
      entries.push({
        row,
        subtitle: t('cooperative.listOfPaymentsWidget.actionRequiredReportSubtitle'),
        buttonLabel: t('cooperative.listOfPaymentsWidget.reportActionLabel'),
      });
    } else if (row.type === Zeus.PaymentType.EXPENSE_RETURN && rowNeedsOwnPayment(row)) {
      entries.push({
        row,
        subtitle: t('cooperative.listOfPaymentsWidget.actionRequiredReturnSubtitle'),
        buttonLabel: t('cooperative.listOfPaymentsWidget.payByQrActionLabel'),
      });
    }
  }
  return entries;
});

const proofState = (row: IPaymentRow): 'attached' | 'missing' | 'none' => {
  if (!paymentProofHash(row)) return 'none';
  const count = (row.blockchain_data as { proof_count?: number } | null)?.proof_count ?? 0;
  return count > 0 ? 'attached' : 'missing';
};

const onProofUploaded = (row: IPaymentRow): void => {
  const data = (row.blockchain_data ?? {}) as { proof_count?: number };
  row.blockchain_data = { ...data, proof_count: (data.proof_count ?? 0) + 1 };
};

// ─── Колонки BaseTable ──────────────────────────────────────────────────────
const columns = computed<BaseTableColumn<IPaymentRow>[]>(() => {
  if (props.hideActions) {
    return [
      { key: 'created_at', label: t('cooperative.listOfPaymentsWidget.column.createdAt'), width: '130px', sortable: true, nowrap: true },
      { key: 'type', label: t('cooperative.listOfPaymentsWidget.typeHeader') },
      { key: 'quantity', label: t('cooperative.listOfPaymentsWidget.column.amount'), width: '150px', sortable: true, numeric: true, nowrap: true },
      { key: 'status', label: t('cooperative.listOfPaymentsWidget.statusColumnLabel'), width: '170px', sortable: true },
      { key: 'actions', label: t('cooperative.listOfPaymentsWidget.actionsHeader'), width: '130px', align: 'right', nowrap: true },
    ];
  }
  return [
    { key: 'username', label: t('cooperative.listOfPaymentsWidget.column.username'), sortable: true },
    { key: 'created_at', label: t('cooperative.listOfPaymentsWidget.column.createdAt'), width: '130px', sortable: true, nowrap: true },
    { key: 'quantity', label: t('cooperative.listOfPaymentsWidget.column.amount'), width: '150px', sortable: true, numeric: true, nowrap: true },
    { key: 'type', label: t('cooperative.listOfPaymentsWidget.typeHeader') },
    { key: 'status', label: t('cooperative.listOfPaymentsWidget.statusColumnLabel'), width: '150px', sortable: true },
    { key: 'actions', label: t('cooperative.listOfPaymentsWidget.actionsHeader'), width: '150px', align: 'right', nowrap: true },
  ];
});

// ─── Правая панель DetailsDrawer ────────────────────────────────────────────
const drawerOpen = ref(false);
const selectedPaymentId = ref<string | null>(null);

const selectedPayment = computed<IPaymentRow | null>(() => {
  if (!selectedPaymentId.value) return null;
  return items.value.find((p) => p.id === selectedPaymentId.value) ?? null;
});

// Связанный расчётный платёж (возврат/доплата) для открытого платежа выдачи аванса.
const selectedSettlementPayment = computed<{ id: string; isReturn: boolean; isPending: boolean } | null>(() => {
  const current = selectedPayment.value;
  if (!current || current.type !== Zeus.PaymentType.EXPENSE || !current.hash) return null;
  const currentHash = current.hash.toLowerCase();
  const found = items.value.find((p) => {
    if (p.type !== Zeus.PaymentType.EXPENSE_RETURN && p.type !== Zeus.PaymentType.EXPENSE_OVERSPEND) {
      return false;
    }
    if (p.status === Zeus.PaymentStatus.CANCELLED) return false;
    const itemHash = (p.blockchain_data as { item_hash?: string } | null)?.item_hash;
    return itemHash?.toLowerCase() === currentHash;
  });
  if (!found) return null;
  return {
    id: found.id,
    isReturn: found.type === Zeus.PaymentType.EXPENSE_RETURN,
    isPending: found.status === Zeus.PaymentStatus.PENDING,
  };
});

const openDrawer = (row: IPaymentRow): void => {
  selectedPaymentId.value = row.id;
  drawerOpen.value = true;
};

const switchDrawerTo = async (row: IPaymentRow): Promise<void> => {
  drawerOpen.value = false;
  await nextTick();
  openDrawer(row);
};

const openPaymentById = (paymentId: string): void => {
  const target = items.value.find((p) => p.id === paymentId);
  if (target) void switchDrawerTo(target);
};

// ─── Сортировка и загрузка ──────────────────────────────────────────────────
const sortState = reactive({ sortBy: '', sortDir: '' as '' | 'asc' | 'desc' });

const onTableSort = (payload: { sortBy: string; descending: boolean }): void => {
  sortState.sortBy = payload.sortBy;
  sortState.sortDir = payload.descending ? 'desc' : 'asc';
  paymentStore.clear();
  void loadPayments(1);
};

const PAGE_SIZE = 25;

const paymentsFilter = () => (props.username ? { username: props.username } : undefined);
const sortOptions = () => ({
  sortBy: sortState.sortBy || undefined,
  sortOrder: sortState.sortDir
    ? (sortState.sortDir.toUpperCase() as 'ASC' | 'DESC')
    : ('DESC' as const),
});

const loadPayments = async (page = 1): Promise<void> => {
  try {
    onLoading.value = true;
    await paymentStore.loadPayments(paymentsFilter(), { page, limit: PAGE_SIZE, ...sortOptions() });
  } catch (e: unknown) {
    FailAlert(e);
  } finally {
    onLoading.value = false;
  }
};

useLiveReload(
  [
    { code: 'core', table: 'payments' },
    { code: 'core', table: 'payment_files' },
  ],
  async () => {
    try {
      await paymentStore.reloadLoaded(paymentsFilter(), sortOptions(), PAGE_SIZE);
    } catch (e) {
      console.warn('[payments] фоновое перечитывание не удалось', e);
    }
  },
);

const hasMore = computed(
  () => (payments.value?.currentPage ?? 1) < (payments.value?.totalPages ?? 1),
);

const rangeLabel = computed(() => {
  const total = payments.value?.totalCount ?? items.value.length;
  const shown = items.value.length;
  return shown
    ? t('cooperative.listOfPaymentsWidget.rangeLabel', { shown, total })
    : t('cooperative.listOfPaymentsWidget.rangeEmptyLabel', { total });
});

const loadMore = (): void => {
  if (onLoading.value || !hasMore.value) return;
  void loadPayments((payments.value?.currentPage ?? 1) + 1);
};

// После отчёта с недо-/перерасходом перезагружаем реестр, закрываем старый
// платёж аванса и открываем созданный платёж расчёта, чтобы пайщик сразу
// увидел сумму, QR-код и реквизиты возврата.
const onReported = async (settlementHash?: string): Promise<void> => {
  await paymentStore.reloadLoaded(paymentsFilter(), sortOptions(), PAGE_SIZE);
  if (!settlementHash) return;
  const targetHash = settlementHash.toLowerCase();
  let row = items.value.find((p) => p.hash?.toLowerCase() === targetHash);
  if (!row) {
    paymentStore.clear();
    await loadPayments(1);
    row = items.value.find((p) => p.hash?.toLowerCase() === targetHash);
  }
  if (row) await switchDrawerTo(row);
};

// Переход из расчётного платежа (возврат/доплата) к исходному платежу выдачи аванса
// прямо внутри правого дровера.
const openSourcePayment = (itemHash: string): void => {
  const target = items.value.find(
    (p) => p.hash?.toLowerCase() === itemHash.toLowerCase(),
  );
  if (!target) {
    FailAlert(t('cooperative.listOfPaymentsWidget.advancePaymentNotFoundError'));
    return;
  }
  void switchDrawerTo(target);
};

const focusPaymentByHash = async (hash: string): Promise<void> => {
  const normalized = hash.toLowerCase();
  let target = items.value.find((p) => p.hash?.toLowerCase() === normalized);
  if (!target) {
    // Платёж мог не попасть в первую загруженную страницу (например, старый
    // платёж после перехода из Сберкассы) — дочитываем его по хэшу и открываем.
    try {
      await paymentStore.updatePayments(
        { hash, ...(paymentsFilter() ?? {}) },
        { page: 1, limit: 1, ...sortOptions() },
      );
    } catch (e: unknown) {
      console.warn('[payments] не удалось найти платёж по хэшу', e);
    }
    target = items.value.find((p) => p.hash?.toLowerCase() === normalized);
  }
  if (!target) return;
  openDrawer(target);
};

onMounted(async () => {
  paymentStore.clear();
  await loadPayments();
  const focus = route.query.focus;
  if (typeof focus === 'string' && focus) await focusPaymentByHash(focus);
});

watch(
  () => route.query.focus,
  (focus) => {
    if (typeof focus === 'string' && focus) void focusPaymentByHash(focus);
  },
);

// Смена фильтра по пайщику (например сброс фильтра из контекстной строки)
// перезагружает список без пересоздания виджета.
watch(
  () => props.username,
  () => {
    paymentStore.clear();
    void loadPayments(1);
  },
);
</script>

<style lang="scss" scoped>
.payments-widget {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

/* ─── Блок «Требуют вашего действия» (личный стол пайщика) ──────────────── */
.action-queue {
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md);
  box-shadow: var(--p-shadow-card);
  overflow: hidden;
}

.action-queue__head {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  padding: var(--p-3) var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.action-queue__icon {
  color: var(--p-warn);
}

.action-queue__title {
  font-weight: 600;
  color: var(--p-ink);
}

.action-queue__list {
  display: flex;
  flex-direction: column;
}

.action-queue__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-4);
  padding: var(--p-3) var(--p-4);
  cursor: pointer;
  border-bottom: 1px solid var(--p-line);
  transition: background 0.15s ease;

  &:last-child {
    border-bottom: none;
  }

  &:hover {
    background: var(--p-surface-2);
  }
}

.action-queue__info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 auto;
}

.action-queue__label {
  font-weight: 600;
  color: var(--p-ink);
  overflow-wrap: break-word;
}

.action-queue__sub {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.action-queue__right {
  display: flex;
  align-items: center;
  gap: var(--p-4);
  flex-shrink: 0;
}

.action-queue__amount {
  font-weight: 600;
  color: var(--p-ink);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

@media (max-width: 600px) {
  .action-queue__item {
    flex-direction: column;
    align-items: stretch;
    gap: var(--p-3);
  }

  .action-queue__right {
    justify-content: space-between;
  }
}

/* ─── Десктоп таблица vs мобайл карточки ────────────────────────────────── */
.payments-cards.pmt-mobile {
  display: none;
}

@media (max-width: 599px) {
  .pmt-desktop {
    display: none;
  }

  .payments-cards.pmt-mobile {
    display: flex;
  }
}

.payments-cards {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.pay-card {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md);
  box-shadow: var(--p-shadow-card);
  padding: var(--p-3) var(--p-4);
  cursor: pointer;
}

.pay-card--skeleton {
  cursor: default;
}

.pay-card__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
}

.pay-card__name {
  font-weight: 500;
  color: var(--p-ink);
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pay-card__amount {
  display: inline-flex;
  align-items: center;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.pay-card__type {
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
  text-align: right;
  min-width: 0;
  overflow-wrap: break-word;
}

.pay-card__row--meta {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
}

.pay-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-2);
  margin-top: var(--p-2);
}

/* ─── Ячейки таблицы ────────────────────────────────────────────────────── */
.cell-person-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.cell-name {
  font-weight: 600;
  color: var(--p-ink);
  overflow-wrap: break-word;
}

.cell-date {
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.cell-type {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cell-type__main {
  font-weight: 500;
  color: var(--p-ink);
  overflow-wrap: break-word;
}

.cell-type__sub {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  overflow-wrap: break-word;
}

.cell-status {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-2);
}

.cell-actions {
  display: inline-flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--p-2);
}

.dir {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dir__amount {
  color: var(--p-ink);
  font-weight: 600;
}

.dir--in {
  color: var(--p-pos);
}

.dir--out {
  color: var(--p-neg);
}

.proof-icon--ok {
  color: var(--p-pos);
}

.proof-icon--missing {
  color: var(--p-warn);
}

.no-actions {
  color: var(--p-ink-3);
}

.table-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
  width: 100%;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}
</style>
