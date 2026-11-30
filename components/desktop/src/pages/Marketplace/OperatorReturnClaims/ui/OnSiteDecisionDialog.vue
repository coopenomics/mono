<script lang="ts" setup>
import { Zeus } from '@coopenomics/sdk';
import { computed, ref, watch } from 'vue';
import { uiLocale, t } from 'src/shared/i18n';
import { useGlobalStore } from 'src/shared/store';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { signDocument } from 'src/shared/lib/document';
import { TakeoverDialog } from 'src/widgets/Marketplace/TakeoverDialog';
import { BaseInput } from '@coopenomics/ui-kit';
import { FileUploader, type FileUploaderError } from 'src/shared/ui/domain';
import { fileToBase64, formatAsset2Digits } from 'src/shared/lib/utils';
import { marketplaceOrderSaleUnitLabel } from 'src/shared/lib/consts/marketplace-units';
import {
  acceptReturnAtVisit,
  rejectReturnAtVisit,
  fetchChairmanReturnSignablePayload,
  defectCategoryLabel,
  type IAcceptReturnAtVisitInput,
  type MarketplaceReturnClaimView,
} from '../api';

type ReturnClaimPhotoUploadInput = NonNullable<IAcceptReturnAtVisitInput['inspection_photos']>[number];

/**
 * Story 7.3 / 7.4: full-screen takeover для очного осмотра. Открывается уже
 * ПО КОНКРЕТНОЙ заявке — председатель открывает это окно, отсканировав код
 * пришедшего пайщика общим сканером стола (сервер находит заявление,
 * см. `OperatorReturnClaimsPage`), поэтому повторно сверять личность/имущество
 * штрих-кодом здесь не нужно — заявка уже идентифицирована. Председатель:
 *  0. Видит, ЧТО осматривает — товар, гарантийный срок, причину обращения и
 *     фото пайщика (то, что он писал/прикладывал при подаче заявления) — без
 *     этого решение принималось вслепую (см. review 2026-07-27).
 *  1. Записывает результат осмотра (`inspection_result`, до 2000 симв.).
 *  2. Опционально прилагает фото осмотра (до 10 файлов, до 10 МБ каждое).
 *  3. Выбирает действие: «Принять имущество» → подписывает своё заявление
 *     в совет об отмене сделки (1116) → accretrn (заявление уходит на
 *     повестку совета, денег нет); «Не принимать» → rejretrn.
 *
 * Средства восстанавливаются только по решению совета (`onmktrtauth`):
 * сделка отменяется, паевой взнос за возвращённое возвращается на свободный
 * паевой «Стола заказов», членский — на членский кошелёк пайщика, имущество
 * зачисляется в остаток участка.
 */

const DECISION_ACCEPT = 'accept' as const;
const DECISION_REJECT = 'reject' as const;
type Decision = typeof DECISION_ACCEPT | typeof DECISION_REJECT;

const props = defineProps<{
  modelValue: boolean;
  claim: MarketplaceReturnClaimView | null;
  braname: string;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void;
  (e: 'decided'): void;
}>();

const globalStore = useGlobalStore();

const decision = ref<Decision>(DECISION_ACCEPT);
const inspectionResult = ref<string>('');
const selectedFiles = ref<File[]>([]);
const submitting = ref(false);

watch(
  () => [props.modelValue, props.claim?.id],
  ([visible]) => {
    if (visible) {
      decision.value = DECISION_ACCEPT;
      inspectionResult.value = '';
      selectedFiles.value = [];
    }
  },
  { immediate: false },
);

function onUploadError(error: FileUploaderError): void {
  FailAlert(new Error(error.message));
}

function formatDateTime(value: unknown): string {
  if (value === null || value === undefined) return '—';
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString(uiLocale());
}

const claimQuantityLabel = computed(() => {
  if (!props.claim) return '';
  return marketplaceOrderSaleUnitLabel(props.claim.actual_quantity, props.claim.unit_of_measure, props.claim.package_size,);
});

/**
 * Приём имущества — две подписи оператора под одним нажатием: своё заявление
 * в совет об отмене сделки (1116; бэкенд собирает его по рекламации пайщика,
 * заказу и результату осмотра) и вторая подпись на рекламации пайщика (1106,
 * тот же документ без регенерации) — с двумя подписями она уйдёт поставщику
 * как гарантийная претензия. С заявлением контракт ставит вопрос на повестку
 * совета; деньги двигаются только по его решению.
 */
async function acceptWithStatement(
  claim: MarketplaceReturnClaimView,
  inspectionPhotos: ReturnClaimPhotoUploadInput[],
): Promise<void> {
  const inspection = inspectionResult.value.trim();
  const docs = await fetchChairmanReturnSignablePayload(claim.id, inspection);
  const signed_statement = await signDocument(docs.cancel_statement, globalStore.username, 1);
  const signed_reclamation = await signDocument(docs.reclamation.rawDocument, globalStore.username, 2, [
    docs.reclamation.document,
  ]);
  const result = await acceptReturnAtVisit({
    claim_id: claim.id,
    braname: props.braname.trim(),
    inspection_result: inspection,
    inspection_photos: inspectionPhotos.length > 0 ? inspectionPhotos : undefined,
    signed_statement,
    signed_reclamation,
  });
  SuccessAlert(
    result.claim.status === Zeus.MarketplaceReturnClaimStatus.ACCEPTED_BY_COUNCIL
      ? t('marketplace.onSiteDecisionDialog.boardCancelledMessage', { amount: formatAsset2Digits(result.claim.total_refund) })
      : result.claim.status === Zeus.MarketplaceReturnClaimStatus.DECLINED_BY_COUNCIL
        ? t('marketplace.onSiteDecisionDialog.boardDeclinedMessage')
        : t('marketplace.onSiteDecisionDialog.acceptedPendingBoardMessage'),
  );
}

async function confirm(): Promise<void> {
  if (!props.claim) return;
  if (!inspectionResult.value.trim()) {
    FailAlert(new Error(t('marketplace.error.returnClaimInspectionResultRequired')));
    return;
  }
  if (!props.braname.trim()) {
    FailAlert(new Error(t('marketplace.error.returnClaimBranchNotSelected')));
    return;
  }
  submitting.value = true;
  try {
    const inspectionPhotos: ReturnClaimPhotoUploadInput[] = await Promise.all(
      selectedFiles.value.map(async (file) => ({
        base64: await fileToBase64(file),
        mime_type: file.type,
      })),
    );
    if (decision.value === DECISION_ACCEPT) {
      await acceptWithStatement(props.claim, inspectionPhotos);
    } else {
      await rejectReturnAtVisit({
        claim_id: props.claim.id,
        braname: props.braname.trim(),
        inspection_result: inspectionResult.value.trim(),
        inspection_photos: inspectionPhotos.length > 0 ? inspectionPhotos : undefined,
      });
      SuccessAlert(t('marketplace.onSiteDecisionDialog.declinedOnSiteMessage'));
    }
    emit('decided');
    emit('update:modelValue', false);
  } catch (e) {
    FailAlert(e, t('marketplace.onSiteDecisionDialog.chainError'));
  } finally {
    submitting.value = false;
  }
}

function cancel(): void {
  emit('update:modelValue', false);
}

const kind = computed<'success' | 'danger'>(() =>
  decision.value === DECISION_ACCEPT ? 'success' : 'danger',
);
const confirmLabel = computed(() =>
  decision.value === DECISION_ACCEPT
    ? t('marketplace.onSiteDecisionDialog.acceptSubmit')
    : t('marketplace.onSiteDecisionDialog.declineOnSiteSubmit'),
);
const confirmDisabled = computed(() => submitting.value || !inspectionResult.value.trim());

const decisionOptions = [
  { label: t('marketplace.onSiteDecisionDialog.acceptConfirmText'), value: DECISION_ACCEPT, color: 'positive' },
  { label: t('marketplace.onSiteDecisionDialog.declineConfirmText'), value: DECISION_REJECT, color: 'negative' },
];
</script>

<template lang="pug">
TakeoverDialog(
  :model-value="modelValue"
  :title="claim ? $t(`marketplace.onSiteDecisionDialog.title`, { claimId: claim.id.slice(0, 8) }) : $t('marketplace.onSiteDecisionDialog.titleFallback')"
  :lead-text="claim ? $t(`marketplace.onSiteDecisionDialog.subtitle`, { orderId: claim.order_id.slice(0, 8), ordererName: claim.orderer_name || claim.orderer_account, amount: formatAsset2Digits(claim.fact_cost) }) : ''"
  :kind="kind"
  :confirm-label="confirmLabel"
  :cancel-label="$t('common.action.close')"
  :loading="submitting"
  :disable-confirm="confirmDisabled"
  @update:model-value="(v: boolean) => emit('update:modelValue', v)"
  @confirm="confirm"
  @cancel="cancel"
)
  template(#default v-if="claim")
    .mp-return-onsite
      q-card(flat bordered).q-mb-md
        q-card-section
          .text-subtitle1.q-mb-sm {{ $t('marketplace.onSiteDecisionDialog.subjectTitle') }}
          .mp-return-onsite__facts
            .mp-return-onsite__fact(v-if="claim.product_name")
              .mp-return-onsite__fact-label {{ $t('marketplace.onSiteDecisionDialog.productLabel') }}
              .mp-return-onsite__fact-value {{ claim.product_name }} · {{ claimQuantityLabel }}
            .mp-return-onsite__fact(v-if="claim.warranty_until")
              .mp-return-onsite__fact-label {{ $t('marketplace.onSiteDecisionDialog.warrantyUntilLabel') }}
              .mp-return-onsite__fact-value {{ formatDateTime(claim.warranty_until) }}
            .mp-return-onsite__fact
              .mp-return-onsite__fact-label {{ $t('marketplace.onSiteDecisionDialog.reasonLabel') }}
              .mp-return-onsite__fact-value {{ claim.reason_text }}
            .mp-return-onsite__fact(v-if="claim.defect_category")
              .mp-return-onsite__fact-label {{ $t('marketplace.onSiteDecisionDialog.defectCategoryLabel') }}
              .mp-return-onsite__fact-value {{ defectCategoryLabel(claim.defect_category) }}
          .row.q-mt-md.q-gutter-sm(v-if="claim.photos.length > 0")
            a.mp-return-onsite__thumb(
              v-for="(p, i) in claim.photos" :key="p.content_hash"
              :href="p.url" target="_blank" rel="noopener"
            )
              img(:src="p.url" :alt="$t(`marketplace.onSiteDecisionDialog.photoLabel`, { index: i + 1 })")

      q-card(flat bordered).q-mb-md
        q-card-section
          .text-subtitle1 {{ $t('marketplace.onSiteDecisionDialog.stepResultTitle') }}
          BaseInput.q-mt-sm(
            v-model="inspectionResult"
            type="textarea"
            autogrow
            counter
            maxlength="2000"
            :label="$t('marketplace.onSiteDecisionDialog.resultLabel')"
          )

      q-card(flat bordered).q-mb-md
        q-card-section
          .text-subtitle1.q-mb-sm {{ $t('marketplace.onSiteDecisionDialog.stepPhotosTitle') }}
          FileUploader(
            v-model="selectedFiles"
            multiple
            accept="image/jpeg,image/png,image/webp"
            :max-size="10 * 1024 * 1024"
            :max-files="10"
            :title="$t('marketplace.onSiteDecisionDialog.photoDropHint')"
            @error="onUploadError"
          )

      q-card(flat bordered).q-pa-md
        .text-subtitle1.q-mb-sm {{ $t('marketplace.onSiteDecisionDialog.stepDecisionTitle') }}
        q-option-group(
          v-model="decision"
          :options="decisionOptions"
          type="radio"
        )
        .banner.banner--pos.q-mt-md(v-if="decision === DECISION_ACCEPT")
          q-icon.banner__icon(name="check_circle", size="20px")
          .banner__body {{ $t('marketplace.onSiteDecisionDialog.acceptExplanation', { amount: formatAsset2Digits(claim.total_refund) }) }}
        .banner.banner--warn.q-mt-md(v-else)
          q-icon.banner__icon(name="info", size="20px")
          .banner__body {{ $t('marketplace.onSiteDecisionDialog.declineExplanation') }}
</template>

<style scoped lang="scss">
.mp-return-onsite {
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);

  &__facts {
    display: flex;
    flex-direction: column;
    gap: var(--p-3, 12px);
  }

  &__fact {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  &__fact-label {
    font-size: var(--p-fs-body-sm, 13px);
    color: var(--p-ink-3);
  }

  &__fact-value {
    font-size: var(--p-fs-body, 14px);
    color: var(--p-ink);
    overflow-wrap: anywhere;
  }

  &__thumb {
    display: inline-block;
    width: 96px;
    height: 96px;
    border: 1px solid var(--p-line);
    border-radius: var(--p-r-sm, 8px);
    overflow: hidden;

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }
}
</style>
