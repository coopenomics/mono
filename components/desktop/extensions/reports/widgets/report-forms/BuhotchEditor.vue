<template lang="pug">
.buhotch-editor(v-if='editsValue')
  //- === Титул ===
  .editor-section
    h3.section-title {{ $t('reports.buhotchEditor.titleSectionTitle') }}

    .fields-grid
      BaseInput(
        :label='$t("reports.buhotchEditor.correctionNumberLabel")'
        type='number'
        :model-value='editsValue.header.correctionNumber'
        @update:model-value='v => updateField("header.correctionNumber", clampInt(v, 0, 999))'
        :rules='[v => (v >= 0 && v <= 999) || "0..999"]'
        :error='msgFor("header.correctionNumber") || undefined'
      )
      BaseInput(
        :label='$t("reports.buhotchEditor.reportYearLabel")'
        type='number'
        :model-value='editsValue.header.reportYear'
        @update:model-value='v => updateField("header.reportYear", clampInt(v, 2000, 2100))'
        :error='msgFor("header.reportYear") || undefined'
      )
      BaseInput(
        :label='$t("reports.buhotchEditor.docDateLabel")'
        :model-value='editsValue.header.docDate'
        @update:model-value='v => updateField("header.docDate", v)'
        mask='##.##.####'
        :rules='[reportRules.dateDdMmYyyy()]'
        :error='msgFor("header.docDate") || undefined'
      )

    .fields-grid
      BaseCheckbox(
        :label='$t("reports.buhotchEditor.auditRequiredLabel")'
        :model-value='editsValue.header.audit'
        @update:model-value='v => updateField("header.audit", !!v)'
      )
        q-tooltip {{ $t('reports.buhotchEditor.auditRequiredHint') }}
      BaseCheckbox(
        :label='$t("reports.buhotchEditor.approvedByMeetingLabel")'
        :model-value='editsValue.header.approved'
        @update:model-value='v => updateField("header.approved", !!v)'
      )
        q-tooltip {{ $t('reports.buhotchEditor.approvedByMeetingHint') }}

  //- === Организация ===
  .editor-section
    h3.section-title {{ $t('reports.buhotchEditor.organizationSectionTitle') }}

    BaseInput.q-mb-sm(
      :label='$t("reports.buhotchEditor.orgNameLabel")'
      :model-value='editsValue.organization.orgName'
      @update:model-value='v => updateField("organization.orgName", v)'
      :rules='[reportRules.length(1, 1000)]'
      :error='msgFor("organization.orgName") || undefined'
    )

    .fields-grid
      BaseInput(
        :label='$t("reports.buhotchEditor.innLabel")'
        :model-value='editsValue.organization.inn'
        @update:model-value='v => updateField("organization.inn", v)'
        :rules='[reportRules.innUl()]'
        :error='msgFor("organization.inn") || undefined'
        mask='##########'
        mono
      )
      BaseInput(
        :label='$t("reports.buhotchEditor.kppLabel")'
        :model-value='editsValue.organization.kpp'
        @update:model-value='v => updateField("organization.kpp", String(v || "").toUpperCase())'
        :rules='[reportRules.kpp()]'
        :error='msgFor("organization.kpp") || undefined'
        :maxlength='9'
        mono
      )
      BaseInput(
        :label='$t("reports.buhotchEditor.okpoLabel")'
        :model-value='editsValue.organization.okpo || ""'
        @update:model-value='v => updateField("organization.okpo", v || null)'
        :rules='[reportRules.optionalRegex(/^\\d{8}(\\d{2})?$/, $t("reports.buhotchEditor.okpoFormatError"))]'
        :error='msgFor("organization.okpo") || undefined'
        mono
      )

    .fields-grid
      BaseInput(
        :label='$t("reports.buhotchEditor.okfsLabel")'
        :model-value='editsValue.organization.okfs'
        @update:model-value='v => updateField("organization.okfs", v)'
        :rules='[reportRules.okfs()]'
        :error='msgFor("organization.okfs") || undefined'
        mono
      )
      BaseInput(
        :label='$t("reports.buhotchEditor.okopfLabel")'
        :model-value='editsValue.organization.okopf'
        @update:model-value='v => updateField("organization.okopf", v)'
        :rules='[reportRules.okopf()]'
        :error='msgFor("organization.okopf") || undefined'
        mono
      )

    BaseInput(
      :label='$t("reports.buhotchEditor.addressLabel")'
      :model-value='editsValue.organization.address || ""'
      @update:model-value='v => updateField("organization.address", v || null)'
      type='textarea'
      autogrow
      :rules='[reportRules.optionalRegex(/^.{1,255}$/, $t("reports.buhotchEditor.addressLengthError"))]'
      :error='msgFor("organization.address") || undefined'
    )

  //- === Подписант ===
  .editor-section
    h3.section-title {{ $t('reports.buhotchEditor.signerSectionTitle') }}

    q-option-group.q-mb-sm(
      :model-value='editsValue.signer.type'
      @update:model-value='v => updateField("signer.type", v)'
      :options='signerTypeOptions'
      inline
    )

    .fields-grid
      BaseInput(
        :label='$t("reports.buhotchEditor.signerLastNameLabel")'
        :model-value='editsValue.signer.lastName'
        @update:model-value='v => updateField("signer.lastName", v)'
        :rules='[v => !!v || $t("reports.buhotchEditor.requiredHint")]'
        :error='msgFor("signer.lastName") || undefined'
      )
      BaseInput(
        :label='$t("reports.buhotchEditor.signerFirstNameLabel")'
        :model-value='editsValue.signer.firstName'
        @update:model-value='v => updateField("signer.firstName", v)'
        :rules='[v => !!v || $t("reports.buhotchEditor.requiredHint")]'
        :error='msgFor("signer.firstName") || undefined'
      )
      BaseInput(
        :label='$t("reports.buhotchEditor.signerMiddleNameLabel")'
        :model-value='editsValue.signer.middleName || ""'
        @update:model-value='v => updateField("signer.middleName", v || null)'
      )

    BaseInput(
      v-if='editsValue.signer.type === "representative"'
      :label='$t("reports.buhotchEditor.signerRepDocLabel")'
      :model-value='editsValue.signer.repDoc || ""'
      @update:model-value='v => updateField("signer.repDoc", v || null)'
      :rules='[reportRules.length(1, 120)]'
      :error='msgFor("signer.repDoc") || undefined'
    )

  //- === Баланс ===
  .editor-section
    h3.section-title {{ $t('reports.buhotchEditor.balanceSectionTitle') }}

    .balance-table
      .balance-header
        .bh-label {{ $t('reports.buhotchEditor.column.indicator') }}
        .bh-code {{ $t('reports.buhotchEditor.column.code') }}
        .bh-col {{ $t('reports.buhotchEditor.column.yearReport', { year: editsValue.header.reportYear }) }}
        .bh-col {{ $t('reports.buhotchEditor.column.yearPrev', { year: editsValue.header.reportYear - 1 }) }}
        .bh-col {{ $t('reports.buhotchEditor.column.yearPrevPrev', { year: editsValue.header.reportYear - 2 }) }}

      .balance-section-title {{ $t('reports.buhotchEditor.assetSectionLabel') }}

      BalanceRowEditor(
        :label='$t("reports.buhotchEditor.assetNonMatFinLabel")'
        code='1170'
        :row='editsValue.balance.nonMaterialAndLongFin'
        base-path='balance.nonMaterialAndLongFin'
        :field-errors='props.fieldErrors'
        @update='row => updateRow("balance.nonMaterialAndLongFin", row)'
      )
      BalanceRowEditor(
        :label='$t("reports.buhotchEditor.assetCashLabel")'
        code='1250'
        :row='editsValue.balance.cash'
        base-path='balance.cash'
        :field-errors='props.fieldErrors'
        @update='row => updateRow("balance.cash", row)'
      )
      BalanceRowEditor(
        :label='$t("reports.buhotchEditor.assetFinInvLabel")'
        code='1260'
        :row='editsValue.balance.shortTermFin'
        base-path='balance.shortTermFin'
        :field-errors='props.fieldErrors'
        @update='row => updateRow("balance.shortTermFin", row)'
      )
      BalanceRowEditor.total(
        :label='$t("reports.buhotchEditor.assetTotalLabel")'
        code='1600'
        :row='editsValue.balance.assetsTotal'
        base-path='balance.assetsTotal'
        :field-errors='props.fieldErrors'
        @update='row => updateRow("balance.assetsTotal", row)'
      )

      .balance-section-title {{ $t('reports.buhotchEditor.passiveSectionLabel') }}

      BalanceRowEditor(
        :label='$t("reports.buhotchEditor.passiveTargetLabel")'
        code='1350'
        :row='editsValue.balance.targetFunds'
        base-path='balance.targetFunds'
        :field-errors='props.fieldErrors'
        @update='row => updateRow("balance.targetFunds", row)'
      )
      BalanceRowEditor.total(
        :label='$t("reports.buhotchEditor.passiveTotalLabel")'
        code='1700'
        :row='editsValue.balance.passivesTotal'
        base-path='balance.passivesTotal'
        :field-errors='props.fieldErrors'
        @update='row => updateRow("balance.passivesTotal", row)'
      )

    BaseBanner.q-mt-md(
      v-if='balanceDelta !== null'
      :variant='Math.abs(balanceDelta) <= 1 ? "info" : "neg"'
    )
      span(v-if='Math.abs(balanceDelta) <= 1')
        | {{ $t('reports.buhotchEditor.balanceOkText', { delta: balanceDelta }) }}
      span(v-else)
        | {{ $t('reports.buhotchEditor.balanceMismatchText', { delta: balanceDelta }) }}

  //- === Пояснения ===
  .editor-section
    h3.section-title {{ $t('reports.buhotchEditor.notesSectionTitle') }}

    BaseInput(
      :label='$t("reports.buhotchEditor.notesFileNameLabel")'
      :model-value='editsValue.notes.explanationFileName'
      @update:model-value='v => updateField("notes.explanationFileName", v)'
      :hint='$t("reports.buhotchEditor.notesFileNameHint")'
      :rules='[reportRules.length(1, 255)]'
    )
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { BaseBanner, BaseCheckbox, BaseInput } from '@coopenomics/ui-kit'
import { Selectors } from '@coopenomics/sdk'
import BalanceRowEditor from './BalanceRowEditor.vue'
import { t } from '../../i18n'
import { cloneEdits } from 'app/extensions/reports/shared/lib/clone-edits'

const { reportRules } = Selectors

interface BalanceRow {
  otch: number
  prev: number
  prePrev: number
}

interface BuhotchEdits {
  header: {
    idFile: string
    programVersion: string
    docDate: string
    reportYear: number
    correctionNumber: number
    audit: boolean
    approved: boolean
  }
  organization: {
    orgName: string
    inn: string
    kpp: string
    address: string | null
    okpo: string | null
    okfs: string
    okopf: string
  }
  signer: {
    type: 'chairman' | 'representative'
    lastName: string
    firstName: string
    middleName: string | null
    repDoc: string | null
  }
  balance: {
    assetsTotal: BalanceRow
    nonMaterialAndLongFin: BalanceRow | null
    cash: BalanceRow | null
    shortTermFin: BalanceRow | null
    passivesTotal: BalanceRow
    targetFunds: BalanceRow | null
  }
  notes: {
    explanationFileName: string
  }
}

const editsModel = defineModel<BuhotchEdits | null>('edits', { required: true })

const props = defineProps<{
  /** Серверные ошибки валидации: ключ = JSONPath поля. */
  fieldErrors?: Record<string, string[]>
}>()

const emit = defineEmits<{
  (e: 'dirty', path: string): void
}>()

const editsValue = computed(() => editsModel.value)

function msgFor(path: string): string {
  return props.fieldErrors?.[path]?.[0] ?? ''
}

const signerTypeOptions = [
  { label: t('reports.buhotchEditor.signerType.chairmanOption'), value: 'chairman' },
  { label: t('reports.buhotchEditor.signerType.representativeOption'), value: 'representative' },
]

function setByPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.')
  let current: Record<string, unknown> = obj
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i]
    const next = current[part]
    if (next === null || next === undefined || typeof next !== 'object') {
      current[part] = {}
    }
    current = current[part] as Record<string, unknown>
  }
  current[parts[parts.length - 1]] = value
}

function updateField(path: string, value: unknown): void {
  const current = editsModel.value
  if (!current) return
  const next = cloneEdits(current) as unknown as Record<string, unknown>
  setByPath(next, path, value)
  editsModel.value = next as unknown as BuhotchEdits
  emit('dirty', path)
}

function updateRow(path: string, row: BalanceRow | null): void {
  updateField(path, row)
}

function clampInt(v: unknown, min: number, max: number): number {
  const n = Number(v ?? 0)
  if (!Number.isFinite(n)) return min
  return Math.max(min, Math.min(max, Math.round(n)))
}

const balanceDelta = computed(() => {
  const b = editsModel.value?.balance
  if (!b) return null
  return b.assetsTotal.otch - b.passivesTotal.otch
})
</script>

<style scoped lang="scss">
.buhotch-editor {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-3);
}

.editor-section {
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  padding: var(--p-4);
}

.section-title {
  margin: 0 0 var(--p-3);
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
}

.fields-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: var(--p-3);
  margin-bottom: var(--p-3);

  &:last-child {
    margin-bottom: 0;
  }
}

.balance-table {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  overflow: hidden;
  font-size: var(--p-fs-body-sm);
}

.balance-header {
  display: grid;
  grid-template-columns: 1fr 60px repeat(3, 140px);
  gap: var(--p-2);
  padding: var(--p-2) var(--p-3);
  background: var(--p-surface-2);
  font-weight: 600;
  color: var(--p-ink-2);
  border-bottom: 1px solid var(--p-line);

  .bh-code {
    text-align: center;
  }

  .bh-col {
    text-align: right;
  }
}

.balance-section-title {
  padding: var(--p-2) var(--p-3);
  font-weight: 600;
  color: var(--p-ink-2);
  background: var(--p-surface-2);
  border-bottom: 1px solid var(--p-line);
}
</style>
