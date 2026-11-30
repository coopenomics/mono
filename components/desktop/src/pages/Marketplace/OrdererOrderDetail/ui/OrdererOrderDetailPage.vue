<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useRoute, useRouter } from 'vue-router';
import { debounce } from 'quasar';
import { Zeus } from '@coopenomics/sdk';
import { FailAlert } from 'src/shared/api';
import { BaseBadge, BaseButton, BaseCard } from '@coopenomics/ui-kit';
import { Map as MapView } from 'src/shared/ui/Map';
import { ActivityTimeline, type ActivityEvent } from 'src/shared/ui/domain';
import { OfferGallery } from 'src/widgets/Marketplace/OfferGallery';
import { HandoffCodeDialog } from 'src/widgets/Marketplace/HandoffCode';
import { CancelOrderDialog } from 'src/widgets/Marketplace/CancelOrderDialog';
import { ReviewFormDialog } from 'src/widgets/Marketplace/ReviewFormDialog';
import { loadMyReviewByOrder, type MarketplaceReviewView } from 'src/entities/MarketplaceReview';
import {
  HandoffTokenKind,
  marketLiveTables,
  applyMembershipFee,
  getMembershipFeePercent,
} from 'src/shared/lib/marketplace';
import { orderStatusDisplay, orderProgress } from 'src/widgets/Marketplace/OrderCard';
import { marketplaceOrderUnitLabel, marketplaceOrderSaleUnit, marketplaceOrderQuantityText } from 'src/shared/lib/consts/marketplace-units';
import { marketplaceOfferImageUrls } from 'src/shared/lib/utils';
import { formatAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { formatDateToLocalTimezone, getTimezoneLabel } from 'src/shared/lib/utils/dates';
import { fetchOrder } from '../../MyOrders/api';
import type { MarketplaceOrderDetailView } from 'src/entities/MarketplaceOrder';
import { fetchOffer } from '../../MarketplaceOfferDetail/api';
import {
  SubmitReturnClaimDialog,
  ReturnClaimDetailsDialog,
  listMyReturnClaims,
  returnClaimStatusLabel,
  returnClaimStatusVariant,
  returnClaimDecisionLabel,
  OPEN_RETURN_CLAIM_STATUSES,
  type MarketplaceReturnClaimView,
} from '../../OrdererReturnClaims';
import { t, t as i18nT } from 'src/shared/i18n';
import { OrderSecurePartCard } from 'src/widgets/Marketplace/OrderSecurePartCard';

/**
 * Детальная страница заказа заказчика. Открывается кликом по карточке на
 * «Моих заказах» (route `marketplace-order-detail`). Показывает товар с
 * обложкой, состав, ПВЗ, хронологию этапов (канон `ActivityTimeline`) и факт
 * выдачи. Управление (отмена до акцепта, «Подписать и получить» на этапе
 * выдачи) — здесь же, дублируя действия карточки. Источник заказа —
 * `marketplaceGetOrder`; обложка догружается из оферты по `offer_id`.
 *
 * Гарантийный возврат живёт тоже здесь (не отдельным разделом меню): пока
 * заказ RECEIVED и не истёк `warranty_until`, доступна подача заявления;
 * статус уже поданной заявки виден рядом — заказчик отслеживает возврат в
 * контексте самого заказа, а не переключаясь на отдельный стол.
 *
 * Live-обновления — realtime: статус ИМЕННО ЭТОГО заказа сменился →
 * персональный ws-сигнал, карточка тихо перечитывается (чужие заказы
 * отфильтровываются по order_id из payload). Страховка — resync канала.
 */

const route = useRoute();
const router = useRouter();
const coopname = computed(() => String(route.params.coopname ?? ''));
const orderId = computed(() => String(route.params.orderId ?? ''));

// Карточка одного заказа: поля ленты и обеспечительная часть (secure_part).
const order = ref<MarketplaceOrderDetailView | null>(null);
const offerImages = ref<string[]>([]);
const loading = ref(false);

const receiveDialogOpen = ref(false);

// Гарантийный возврат: подача заявления и его статус живут прямо на странице
// заказа (не отдельным разделом меню) — заказчик видит срок и действие там же,
// где остальную хронологию, вместо отдельного стола с select'ом заказа.
const returnClaims = ref<MarketplaceReturnClaimView[]>([]);
const submitReturnDialogOpen = ref(false);
const returnDetailsDialogOpen = ref(false);
const selectedReturnClaim = ref<MarketplaceReturnClaimView | null>(null);

const status = computed(() => (order.value ? orderStatusDisplay(order.value.status) : null));
// Пока заказ копится с другими пайщиками до минимального объёма поставки —
// та же полоса, что и на карточке в «Моих заказах» (жалоба 2026-08-02: должна
// быть видна и на самой странице заказа, не только в списке).
const progress = computed(() => (order.value ? orderProgress(order.value) : undefined));
const unitShort = computed(() =>
  marketplaceOrderUnitLabel(order.value?.unit_of_measure),
);
// Кол-во «как заказывал» (Эпик 18): по мере — базовое количество, упаковкой —
// число упаковок (а не итоговый объём в базовой единице). Для сверки
// «Заказ vs Факт» ниже используется база (unitShort) — там сравниваются
// количества в одной мере, включая возможную недопоставку неполной упаковки.
const orderSaleUnit = computed(() =>
  order.value
    ? marketplaceOrderSaleUnit(order.value.quantity, order.value.unit_of_measure, order.value.package_size)
    : { units: 0, unitLabel: '' },
);
// То же количество словами — «10 упаковок по 1 л», как в строке «Моих заказов».
const orderQuantityText = computed(() =>
  order.value
    ? marketplaceOrderQuantityText(order.value.quantity, order.value.unit_of_measure, order.value.package_size)
    : '',
);
// Бесплатная отмена (без штрафа) доступна, пока поставщик ещё НЕ акцептовал
// заказ: on-chain это статус ACTIVE; ACCEPTED_PENDING_SUPPLIER(_INDIVIDUAL) —
// тот же ACTIVE on-chain, backend лишь пометил «ждём нажатия Accept
// поставщиком» (см. marketplace-order.types.ts). После акцепта (ACCEPTED и
// далее) контракт уже удерживает штраф при отмене — кнопку скрываем.
const CANCELLABLE_FREE_STATUSES: ReadonlySet<string> = new Set([
  Zeus.MarketplaceOrderStatus.ACTIVE,
  Zeus.MarketplaceOrderStatus.ACCEPTED_PENDING_SUPPLIER,
  Zeus.MarketplaceOrderStatus.ACCEPTED_PENDING_SUPPLIER_INDIVIDUAL,
]);
const cancellable = computed(() => !!order.value && CANCELLABLE_FREE_STATUSES.has(order.value.status));
const cancelDialogOpen = ref(false);
const cancelMessage = computed(() => {
  const o = order.value;
  if (!o) return '';
  return t('marketplace.ordererOrderDetailPage.cancelConfirmText', { orderId: o.id.slice(0, 8), units: orderSaleUnit.value.units, unitLabel: orderSaleUnit.value.unitLabel || i18nT('marketplace.ordererOrderDetail.unitFallback'), amount: formatPrice(o.total_cost_with_fee) });
});

// Заявление подаётся только по выданному заказу (RECEIVED) в пределах окна
// warranty_until — то же поле, которое ПВЗ-оператор устанавливает при
// публикации оффера (Offer.warranty_days), контракт фиксирует на выдаче.
const warrantyUntil = computed(() =>
  order.value?.warranty_until ? new Date(String(order.value.warranty_until)) : null,
);
const warrantyActive = computed(
  () => warrantyUntil.value !== null && warrantyUntil.value.getTime() > Date.now(),
);
// Дата гарантийного срока — форматированная строка для подписи в hero-блоке
// возврата ниже (returnSecondaryText), не отдельная строка сама по себе.
const warrantyRowValue = computed(() =>
  order.value?.warranty_until ? formatDate(order.value.warranty_until) : null,
);
// Возврат допустим по факту выдачи — если выдано меньше заказанного, вернуть
// можно только фактически полученное (backend отклонит запрос сверх этого).
const maxReturnQuantity = computed(
  () => issuanceFact.value?.actual_quantity ?? order.value?.quantity ?? 0,
);
const orderReturnClaims = computed(() =>
  returnClaims.value.filter((c) => c.order_id === orderId.value),
);
// Открытая заявка блокирует подачу новой — backend всё равно отклонит повтор.
const openReturnClaim = computed(
  () => orderReturnClaims.value.find((c) => OPEN_RETURN_CLAIM_STATUSES.has(c.status)) ?? null,
);
// Архивная (решённая) заявка — последняя по дате подачи, чтобы показать её
// исход, даже если по этому же заказу уже можно подать новую.
const latestArchivedReturnClaim = computed(() => {
  const archived = orderReturnClaims.value
    .filter((c) => !OPEN_RETURN_CLAIM_STATUSES.has(c.status))
    .sort((a, b) => new Date(String(b.created_at)).getTime() - new Date(String(a.created_at)).getTime());
  return archived[0] ?? null;
});
const canSubmitReturn = computed(
  () => order.value?.status === Zeus.MarketplaceOrderStatus.RECEIVED && warrantyActive.value && !openReturnClaim.value,
);
// Что показать в блоке возврата: открытая заявка приоритетнее архивной.
const displayedReturnClaim = computed(() => openReturnClaim.value ?? latestArchivedReturnClaim.value);

// Иконка+заголовок+подпись — единая композиция «что сейчас с возвратом»
// (как .onsite-gate__head рядом: иконка слева, жирная строка состояния,
// под ней приглушённая деталь). Статус заявления, если она есть, выносится
// в BaseBadge отдельно — здесь заголовок общий («Заявление на возврат»),
// чтобы не дублировать один и тот же текст дважды.
const returnHeroIcon = computed(() => {
  if (displayedReturnClaim.value) return 'inventory_2';
  if (canSubmitReturn.value) return 'event_available';
  return 'event_busy';
});
const returnPrimaryText = computed(() => {
  if (displayedReturnClaim.value) return t('marketplace.ordererOrderDetailPage.returnClaimLabel');
  if (canSubmitReturn.value) return t('marketplace.ordererOrderDetailPage.warrantyAvailable');
  return warrantyUntil.value ? t('marketplace.ordererOrderDetailPage.warrantyExpired') : t('marketplace.ordererOrderDetailPage.warrantyNotProvided');
});
const returnSecondaryText = computed(() => {
  if (!warrantyRowValue.value) return '';
  return displayedReturnClaim.value || canSubmitReturn.value
    ? t('marketplace.ordererOrderDetailPage.warrantyUntil', { date: warrantyRowValue.value })
    : warrantyRowValue.value;
});

// requirement b6: заказчику показываем цену С членским взносом (как в
// каталоге) — order.total_cost_with_fee уже посчитан бэком (total_cost +
// membership_fee, зафиксированный контрактом по ставке на момент заказа).
const totalWithFee = computed(() => (order.value ? Number(order.value.total_cost_with_fee) : 0));
const unitPriceWithFee = computed(() =>
  order.value && order.value.quantity > 0 ? totalWithFee.value / order.value.quantity : 0,
);

// «Факт выдачи»: issuance_fact.fact_cost с бэка — себестоимость без взноса
// (та же природа, что order.total_cost). Доразбивка недо-/перевыдачи
// (computeIssuanceDiff, стол оператора) уже возвращает взнос пропорционально
// расхождению — здесь та же ставка применяется к каждой стороне отдельно,
// чтобы «Заказ» и «Факт» были в одних единицах с «Суммой заказа» выше.
const feePercent = ref(0);
const factCostWithFee = computed(() =>
  issuanceFact.value ? applyMembershipFee(Number(issuanceFact.value.fact_cost), feePercent.value) : 0,
);

const pvzName = computed(() => order.value?.delivery_point_name || order.value?.delivery_braname || '');
const pvzAddress = computed(() => order.value?.delivery_point_address || '');

// Координаты ПВЗ (живой геокод КУ) — карта «куда ехать» прямо на странице
// заказа. Показываем, только когда участок геокодирован.
const pvzLat = computed(() =>
  typeof order.value?.delivery_point_lat === 'number' ? order.value.delivery_point_lat : null,
);
const pvzLng = computed(() =>
  typeof order.value?.delivery_point_lng === 'number' ? order.value.delivery_point_lng : null,
);
const hasMap = computed(() => pvzLat.value !== null && pvzLng.value !== null);

// Факт выдачи появляется, когда оператор открыл выдачу.
const issuanceFact = computed(() => order.value?.issuance_fact ?? null);

// Отзыв заказчик оставляет после получения — и по возвращённому заказу тоже:
// он имущество получил и видел.
const review = ref<MarketplaceReviewView | null>(null);
const reviewDialogOpen = ref(false);
const canReview = computed(
  () =>
    order.value?.status === Zeus.MarketplaceOrderStatus.RECEIVED ||
    order.value?.status === Zeus.MarketplaceOrderStatus.RETURNED,
);
const reviewHidden = computed(() => review.value?.status === Zeus.MarketplaceReviewStatus.HIDDEN);

async function loadReview(): Promise<void> {
  if (!orderId.value) return;
  try {
    review.value = await loadMyReviewByOrder(orderId.value);
  } catch {
    // Некритично для страницы заказа — без данных блок предложит оставить отзыв,
    // а сервер повторный отзыв не примет.
  }
}

function onReviewSaved(saved: MarketplaceReviewView): void {
  review.value = saved;
}

// Хронология этапов → канон ActivityTimeline. Берём только проставленные
// отметки времени; тип события задаёт цвет иконки на ленте.
const timelineEvents = computed<ActivityEvent[]>(() => {
  const o = order.value;
  if (!o) return [];
  const events: ActivityEvent[] = [];
  const add = (id: string, type: ActivityEvent['type'], icon: string, title: string, date: unknown) => {
    if (date !== null && date !== undefined && date !== '') {
      events.push({ id, type, icon, title, date: String(date) });
    }
  };
  add('created', 'create', 'shopping_cart', t('marketplace.ordererOrderDetailPage.statusPlaced'), o.created_at);
  add('accepted', 'sign', 'inventory_2', t('marketplace.ordererOrderDetailPage.statusAwaitingShipment'), o.accepted_at);
  // Выдача начинается с подписи заявления заказчиком; отметки подписей
  // членской модели сняты вместе с ней.
  add('opened', 'system', 'lock_open', t('marketplace.ordererOrderDetailPage.statusHandoffSigned'), o.issue_statement_at);
  add('received', 'sign', 'check_circle', t('marketplace.ordererOrderDetailPage.statusReceived'), o.received_at);
  add('cancelled', 'reject', 'cancel', t('marketplace.ordererOrderDetailPage.statusCancelled'), o.cancelled_at);

  // Гарантийный возврат — часть истории заказа, не только текущий статус в
  // карточке выше: подача заявления и каждое решение председателя тоже
  // попадают в общую хронологию.
  for (const claim of orderReturnClaims.value) {
    add(
      `return-submitted-${claim.id}`,
      'create',
      'assignment_return',
      t('marketplace.ordererOrderDetailPage.statusReturnClaimSubmitted'),
      claim.created_at,
    );
    for (const entry of claim.decision_log) {
      const isReject = entry.decision === 'reject_remote' || entry.decision === 'reject_at_visit';
      add(
        `return-decision-${claim.id}-${entry.tx_hash}`,
        isReject ? 'reject' : 'sign',
        isReject ? 'cancel' : 'check_circle',
        returnClaimDecisionLabel(entry.decision),
        entry.at,
      );
    }
  }

  if (review.value) {
    add('review', 'create', 'rate_review', t('marketplace.ordererOrderDetailPage.statusReviewLeft'), review.value.created_at);
  }

  // Заказные и возвратные события идут из независимых источников — сводим в
  // единую хронологию сортировкой по факту времени (день группирует шаблон
  // ActivityTimeline сам, но порядок ВНУТРИ дня он не переставляет).
  return events.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
});

function formatDate(value: unknown): string {
  // Время с бэкенда в UTC — показываем в настроенном поясе платформы (по
  // умолчанию МСК, см. getTimezone()/env.TIMEZONE) и подписываем его явно:
  // «27.07.2026 19:33» без пояса неоднозначно для пайщика.
  const out = formatDateToLocalTimezone(value, 'DD.MM.YYYY HH:mm');
  return out ? `${out} ${getTimezoneLabel()}` : '—';
}

function formatPrice(value: string | null | undefined): string {
  return `${formatAsset2Digits(String(value ?? '0'))} ₽`;
}

async function loadImages(offerId: string): Promise<void> {
  if (!offerId) return;
  try {
    const offer = await fetchOffer(offerId);
    offerImages.value = marketplaceOfferImageUrls(offer?.images);
  } catch {
    // Изображения некритичны — без них страница работает, показываем плейсхолдер.
    offerImages.value = [];
  }
}

async function load(): Promise<void> {
  if (!orderId.value) return;
  loading.value = true;
  try {
    const fetched = await fetchOrder(orderId.value);
    order.value = fetched;
    if (fetched?.offer_id && !offerImages.value.length) void loadImages(fetched.offer_id);
  } catch (e) {
    FailAlert(e, t('marketplace.ordererOrderDetailPage.loadError'));
  } finally {
    loading.value = false;
  }
}

function goBack(): void {
  void router.push({ name: 'marketplace-my-orders', params: { coopname: coopname.value } });
}

function goReceive(): void {
  receiveDialogOpen.value = true;
}

async function loadReturnClaims(): Promise<void> {
  try {
    returnClaims.value = await listMyReturnClaims();
  } catch {
    // Некритично для страницы заказа — без данных просто не покажем блок возврата.
  }
}

function openSubmitReturn(): void {
  submitReturnDialogOpen.value = true;
}

function openReturnDetails(claim: MarketplaceReturnClaimView): void {
  selectedReturnClaim.value = claim;
  returnDetailsDialogOpen.value = true;
}

function openCancelDialog(): void {
  cancelDialogOpen.value = true;
}

async function onOrderCancelled(): Promise<void> {
  await load();
}

/**
 * Прямая ссылка из приглашения оставить отзыв (`?review=1`) открывает форму
 * сразу. Признак снимается из адреса: обновление страницы форму не возвращает.
 */
async function openReviewFromLink(): Promise<void> {
  if (!route.query.review) return;
  await Promise.all([load(), loadReview()]);
  const { review: _review, ...query } = route.query;
  void router.replace({ query });
  if (canReview.value && !reviewHidden.value) reviewDialogOpen.value = true;
}

onMounted(() => {
  if (route.query.review) void openReviewFromLink();
  else {
    void load();
    void loadReview();
  }
  void loadReturnClaims();
  void getMembershipFeePercent()
    .then((p) => {
      feePercent.value = p;
    })
    .catch(() => undefined);
});

// Открыта одна карточка — реагируем только на сигнал по её order_id, чужие
// переходы заказов пайщика страницу не дёргают.
const reloadLive = debounce(() => {
  if (loading.value) return;
  void load();
}, 400);
useLiveReload(marketLiveTables('order', 'return', 'review'), async () => {
    await reloadLive();
    await loadReturnClaims();
    await loadReview();
  });
</script>

<template lang="pug">
q-page.order-detail(role="region", :aria-label="$t('marketplace.ordererOrderDetailPage.pageAriaLabel')")
  Teleport(to="#header-actions-host", defer)
    BaseButton(variant="secondary", size="sm", @click="goReceive")
      template(#icon-left)
        q-icon(name="qr_code_2", size="16px")
      | {{ $t('marketplace.ordererOrderDetailPage.showQrButton') }}

  .order-detail__col
    BaseButton.order-detail__back(variant="ghost", size="sm", @click="goBack")
      template(#icon-left)
        q-icon(name="arrow_back", size="16px")
      | {{ $t('marketplace.ordererOrderDetailPage.myOrdersLink') }}

    q-inner-loading(:showing="loading && !order")
      q-spinner(color="primary", size="2em")

    template(v-if="order")
      BaseCard.order-detail__card
        .order-detail__hero
          .order-detail__cover
            OfferGallery(:images="offerImages", :alt="order.product_name || $t('marketplace.ordererOrderDetailPage.productLabelFallback')", height="100%", placeholder-icon-size="40px")

          .order-detail__hero-info
            .order-detail__hero-top
              .t-h2.order-detail__title {{ order.product_name || $t('marketplace.ordererOrderDetailPage.productByOfferLabel') }}
              BaseBadge(v-if="status", :variant="status.variant") {{ status.label }}
            .order-detail__sub
              span.order-detail__num №&nbsp;{{ order.id.slice(0, 8) }}
              span(aria-hidden="true") ·
              span {{ formatDate(order.created_at) }}

            .order-detail__progress(v-if="progress !== undefined")
              .order-detail__progress-label
                | {{ $t('marketplace.ordererOrderDetailPage.groupOrderProgress', { percent: Math.round(progress * 100) }) }}
                q-icon(name="help_outline", size="14px", class="order-detail__progress-help")
                  q-tooltip {{ $t('marketplace.ordererOrderDetailPage.groupOrderHint') }}
              q-linear-progress.order-detail__progress-bar(
                :value="progress",
                rounded,
                size="4px",
                color="primary",
                track-color="grey-3"
              )

            .order-detail__facts
              .order-detail__fact
                .order-detail__fact-label {{ $t('marketplace.ordererOrderDetailPage.orderAmountLabel') }}
                .order-detail__fact-value--money {{ formatPrice(String(totalWithFee)) }}
              .order-detail__fact
                .order-detail__fact-label {{ $t('marketplace.ordererOrderDetailPage.column.quantity') }}
                .order-detail__fact-value {{ orderQuantityText }}
              .order-detail__fact
                .order-detail__fact-label {{ $t('marketplace.ordererOrderDetailPage.unitPriceLabel') }}
                .order-detail__fact-value {{ formatPrice(String(unitPriceWithFee)) }}

            .order-detail__hero-cancel(v-if="cancellable")
              BaseButton(variant="danger", size="sm", @click="openCancelDialog") {{ $t('marketplace.ordererOrderDetailPage.cancelOrderButton') }}

      //- После получения заказчику нужны два действия — оценить полученное и, если
      //- что-то не так, заявить возврат. Они стоят сразу под заказом; «где
      //- забрать» и «факт выдачи» после получения — справка, она ниже.
      //- Отзыв о полученном имуществе: оставить, прочитать свой, поправить.
      BaseCard.order-detail__card(v-if="canReview")
        template(#head)
          .t-h3 {{ $t('marketplace.ordererOrderDetailPage.reviewLabel') }}
        .order-detail__review
          template(v-if="review")
            .order-detail__review-head
              q-rating(
                :model-value="review.stars",
                readonly,
                :max="5",
                size="18px",
                color="accent",
                icon="star_border",
                icon-selected="star"
              )
              BaseBadge(v-if="reviewHidden", variant="neutral") {{ $t('marketplace.ordererOrderDetailPage.reviewHiddenBadge') }}
            .order-detail__review-text(v-if="review.text") {{ review.text }}
            .t-muted(v-if="reviewHidden && review.hidden_reason")
              | {{ $t('marketplace.ordererOrderDetailPage.reviewHiddenReason', { reason: review.hidden_reason }) }}
            .order-detail__return-actions(v-if="!reviewHidden")
              BaseButton(variant="secondary", size="sm", @click="reviewDialogOpen = true") {{ $t('marketplace.ordererOrderDetailPage.reviewEditButton') }}
          template(v-else)
            .t-muted {{ $t('marketplace.ordererOrderDetailPage.reviewInvite') }}
            .order-detail__return-actions
              BaseButton(variant="primary", size="sm", @click="reviewDialogOpen = true")
                template(#icon-left)
                  q-icon(name="rate_review", size="16px")
                | {{ $t('marketplace.ordererOrderDetailPage.reviewLeaveButton') }}

      BaseCard.order-detail__card(v-if="order.status === Zeus.MarketplaceOrderStatus.RECEIVED")
        template(#head)
          .t-h3 {{ $t('marketplace.ordererOrderDetailPage.warrantyReturnLabel') }}
        .order-detail__return
          .order-detail__return-hero
            q-icon.order-detail__return-icon(:name="returnHeroIcon", size="24px")
            .order-detail__return-text
              .order-detail__return-primary {{ returnPrimaryText }}
              .order-detail__return-secondary(v-if="returnSecondaryText") {{ returnSecondaryText }}
            BaseBadge.order-detail__return-badge(
              v-if="displayedReturnClaim"
              :variant="returnClaimStatusVariant(displayedReturnClaim.status)"
            )
              | {{ returnClaimStatusLabel(displayedReturnClaim.status) }}

          .order-detail__return-actions(v-if="displayedReturnClaim || canSubmitReturn")
            BaseButton(v-if="displayedReturnClaim", variant="ghost", size="sm", @click="openReturnDetails(displayedReturnClaim)") {{ $t('marketplace.ordererOrderDetailPage.detailsLink') }}
            BaseButton(
              v-if="canSubmitReturn"
              :variant="displayedReturnClaim ? 'secondary' : 'primary'"
              size="sm"
              @click="openSubmitReturn"
            )
              template(#icon-left)
                q-icon(name="assignment", size="16px")
              | {{ displayedReturnClaim ? $t('marketplace.ordererOrderDetailPage.submitNewClaimButton') : $t('marketplace.ordererOrderDetailPage.submitClaimButton') }}

      //- Обеспечительная часть: пайщик видит, когда его паевой взнос станет
      //- членским взносом участка, и что гарантийный возврат до этой даты
      //- вернёт её на свободный паевой.
      OrderSecurePartCard.order-detail__card(v-if="order.secure_part", :part="order.secure_part")

      BaseCard.order-detail__card(v-if="pvzName || pvzAddress")
        template(#head)
          .t-h3 {{ $t('marketplace.ordererOrderDetailPage.pickupLocationLabel') }}
        .order-detail__pvz(:class="{ 'q-mb-sm': hasMap }")
          q-icon(name="place", size="18px")
          .order-detail__pvz-text
            .order-detail__pvz-name(v-if="pvzName") {{ pvzName }}
            .t-muted(v-if="pvzAddress") {{ pvzAddress }}
        MapView(v-if="hasMap", :lat="pvzLat ?? 0", :long="pvzLng ?? 0")

      BaseCard.order-detail__card(v-if="issuanceFact")
        template(#head)
          .t-h3 {{ $t('marketplace.ordererOrderDetailPage.handoffFactLabel') }}
        table.order-detail__table
          thead
            tr
              th
              th.text-right {{ $t('marketplace.ordererOrderDetailPage.column.order') }}
              th.text-right {{ $t('marketplace.ordererOrderDetailPage.column.fact') }}
          tbody
            tr
              td {{ $t('marketplace.ordererOrderDetailPage.column.quantity') }}
              td.text-right {{ order.quantity }} {{ unitShort }}
              td.text-right {{ issuanceFact.actual_quantity }} {{ unitShort }}
            tr
              td {{ $t('marketplace.ordererOrderDetailPage.column.amount') }}
              td.text-right {{ formatPrice(String(totalWithFee)) }}
              td.text-right {{ formatPrice(String(factCostWithFee)) }}

      BaseCard.order-detail__card(v-if="timelineEvents.length")
        template(#head)
          .t-h3 {{ $t('marketplace.ordererOrderDetailPage.timelineTitle') }}
        ActivityTimeline(:events="timelineEvents", group-by-date)

    HandoffCodeDialog(v-model="receiveDialogOpen", :coopname="coopname", :kind="HandoffTokenKind.Receive")

    ReviewFormDialog(
      v-if="order",
      v-model="reviewDialogOpen",
      :order-id="order.id",
      :offer-name="order.product_name",
      :review="review",
      @saved="onReviewSaved"
    )

    CancelOrderDialog(
      v-model="cancelDialogOpen",
      :order-id="orderId",
      :message="cancelMessage",
      @cancelled="onOrderCancelled"
    )

    SubmitReturnClaimDialog(
      v-model="submitReturnDialogOpen",
      :order-id="orderId",
      :max-quantity="maxReturnQuantity",
      :unit-of-measure="order?.unit_of_measure ?? null",
      @submitted="loadReturnClaims"
    )

    ReturnClaimDetailsDialog(
      v-model="returnDetailsDialogOpen",
      :claim="selectedReturnClaim"
    )
</template>

<style scoped lang="scss">
.order-detail {
  // Воздух как в «Моих заказах»: страница заказа во всю ширину, без узкой
  // колонки посередине (слово владельца 10.11.2026).
  padding: var(--p-6, 24px);

  &__col {
    display: flex;
    flex-direction: column;
    gap: var(--p-4, 16px);
  }

  &__back {
    align-self: flex-start;
  }

  &__card {
    display: flex;
    flex-direction: column;
    gap: var(--p-4, 16px);
  }

  // Шапка карточки: обложка слева, реквизиты справа; на узком — в столбик.
  &__hero {
    display: flex;
    gap: var(--p-5, 20px);
    align-items: flex-start;
  }

  &__cover {
    flex: 0 0 auto;
    width: 144px;
    height: 144px;
    border-radius: var(--p-r-md, 12px);
    overflow: hidden;
    border: 1px solid var(--p-line);
    background: var(--p-surface-2);

    :deep(.q-img) {
      width: 100%;
      height: 100%;
    }
  }

  &__hero-info {
    min-width: 0;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: var(--p-4, 16px);
  }

  &__hero-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--p-3, 12px);
  }

  &__title {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  &__sub {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--p-1, 4px) var(--p-2, 8px);
    margin-top: calc(-1 * var(--p-2, 8px));
    font-size: var(--p-fs-body-sm);
    color: var(--p-ink-3);
  }

  &__num {
    font-family: var(--p-mono);
  }

  &__progress {
    max-width: 280px;
  }

  &__progress-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--p-fs-eyebrow, 11px);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--p-ink-3);
    margin-bottom: 4px;
  }

  &__progress-help {
    color: var(--p-ink-3);
    cursor: help;
  }

  &__progress-bar {
    border-radius: var(--p-r-sm, 8px);
  }

  &__facts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--p-4, 16px) var(--p-8, 32px);
  }

  &__fact-label {
    font-size: var(--p-fs-eyebrow, 11px);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--p-ink-3);
    margin-bottom: 2px;
  }

  &__fact-value {
    font-size: var(--p-fs-body);
    color: var(--p-ink);

    &--money {
      font-size: var(--p-fs-h2, 18px);
      font-weight: 700;
      font-feature-settings: 'tnum' 1;
      color: var(--p-ink);
    }
  }

  &__pvz {
    display: flex;
    align-items: flex-start;
    gap: var(--p-2, 8px);
    color: var(--p-ink-3);
  }

  &__pvz-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  &__pvz-name {
    color: var(--p-ink);
    overflow-wrap: anywhere;
  }

  &__table {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;

    th,
    td {
      padding: var(--p-2, 8px);
      border-bottom: 1px solid var(--p-line);
    }

    th {
      font-size: var(--p-fs-body-sm);
      color: var(--p-ink-3);
      font-weight: 600;
    }
  }

  &__return {
    display: flex;
    flex-direction: column;
    gap: var(--p-4, 16px);
  }

  &__review {
    display: flex;
    flex-direction: column;
    gap: var(--p-3, 12px);
  }

  &__review-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--p-3, 12px);
  }

  &__review-text {
    color: var(--p-ink);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  // Иконка + жирная строка состояния + приглушённая деталь снизу — тот же
  // приём, что и .onsite-gate__head (гейт подписи): визуальный якорь слева,
  // иерархия размером/весом текста, а не бейджем-предложением.
  &__return-hero {
    display: flex;
    align-items: center;
    gap: var(--p-3, 12px);
    min-width: 0;
  }

  &__return-icon {
    flex: 0 0 auto;
    color: var(--p-ink-3);
  }

  &__return-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1 1 auto;
  }

  &__return-primary {
    font-size: var(--p-fs-h3, 15px);
    font-weight: 600;
    color: var(--p-ink);
  }

  &__return-secondary {
    font-size: var(--p-fs-body-sm, 13px);
    color: var(--p-ink-3);
  }

  &__return-badge {
    flex: 0 0 auto;
  }

  &__return-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--p-3, 12px);
    padding-top: var(--p-3, 12px);
    border-top: 1px solid var(--p-line);
  }

  // Кнопка отмены — внутри карточки товара, правый нижний угол (единственное
  // место отмены заказа во всём Marketplace, см. review 2026-07-28).
  &__hero-cancel {
    display: flex;
    justify-content: flex-end;
  }
}

@media (max-width: 600px) {
  .order-detail {
    padding: var(--p-3, 12px) var(--p-3, 12px) var(--p-4, 16px);

    &__hero {
      flex-direction: column;
    }

    &__cover {
      width: 100%;
      height: 200px;
    }
  }
}
</style>
