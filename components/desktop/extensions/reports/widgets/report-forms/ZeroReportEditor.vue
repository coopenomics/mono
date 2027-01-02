<template lang="pug">
.zero-editor(v-if='editsValue')
  .editor-section
    h3.section-title {{ headerTitle }}

    .fields-grid
      BaseInput(
        :label='$t("reports.zeroReportEditor.reportYearLabel")'
        type='number'
        :model-value='editsValue.header.reportYear'
        @update:model-value='v => updateField("header.reportYear", clampInt(v, 2000, 2100))'
        :error='msgFor("header.reportYear") || undefined'
      )
      BaseInput(
        v-if='periodKind !== "none"'
        :label='periodLabel'
        type='number'
        :model-value='editsValue.header.period ?? 1'
        @update:model-value='v => updateField("header.period", clampInt(v, 1, periodMax))'
        :error='msgFor("header.period") || undefined'
      )
      BaseInput(
        :label='$t("reports.zeroReportEditor.correctionNumberLabel")'
        type='number'
        :model-value='editsValue.header.correctionNumber'
        @update:model-value='v => updateField("header.correctionNumber", clampInt(v, 0, 999))'
        :rules='[v => (v >= 0 && v <= 999) || "0..999"]'
        :error='msgFor("header.correctionNumber") || undefined'
      )

  .editor-section
    h3.section-title {{ $t('reports.zeroReportEditor.organizationTitle') }}
    .text-caption.t-muted.q-mb-sm {{ $t('reports.zeroReportEditor.readonlyHint') }}

    BaseInput.org-name(
      :label='$t("reports.zeroReportEditor.orgNameLabel")'
      :model-value='editsValue.organization.orgName'
      readonly
      disabled
    )

    .fields-grid
      BaseInput(
        :label='$t("reports.zeroReportEditor.innLabel")'
        :model-value='editsValue.organization.inn'
        readonly
        disabled
        mono
      )
      BaseInput(
        :label='$t("reports.zeroReportEditor.kppLabel")'
        :model-value='editsValue.organization.kpp'
        readonly
        disabled
        mono
      )
      BaseInput(
        v-if='needs.oktmo'
        :label='$t("reports.zeroReportEditor.oktmoLabel")'
        :model-value='editsValue.organization.oktmo || ""'
        readonly
        disabled
        mono
      )

    .fields-grid(v-if='needs.sfrExtras')
      BaseInput(
        :label='$t("reports.zeroReportEditor.okvedLabel")'
        :model-value='editsValue.organization.okved || ""'
        readonly
        disabled
        mono
      )
      BaseInput(
        :label='$t("reports.zeroReportEditor.ogrnLabel")'
        :model-value='editsValue.organization.ogrn || ""'
        readonly
        disabled
        mono
      )

  .editor-section
    h3.section-title {{ $t('reports.zeroReportEditor.signerTitle') }}
    .text-caption.t-muted.q-mb-sm {{ $t('reports.zeroReportEditor.readonlyHint') }}

    q-option-group.q-mb-sm(
      :model-value='editsValue.signer.type'
      :options='signerTypeOptions'
      disable
      inline
    )

    .fields-grid
      BaseInput(
        :label='$t("reports.zeroReportEditor.lastNameLabel")'
        :model-value='editsValue.signer.lastName'
        readonly
        disabled
      )
      BaseInput(
        :label='$t("reports.zeroReportEditor.firstNameLabel")'
        :model-value='editsValue.signer.firstName'
        readonly
        disabled
      )
      BaseInput(
        :label='$t("reports.zeroReportEditor.middleNameLabel")'
        :model-value='editsValue.signer.middleName || ""'
        readonly
        disabled
      )

    BaseInput(
      v-if='editsValue.signer.type === "representative"'
      :label='$t("reports.zeroReportEditor.repDocLabel")'
      :model-value='editsValue.signer.repDoc || ""'
      readonly
      disabled
    )

    .fields-grid(v-if='needs.snils')
      BaseInput(
        :label='$t("reports.zeroReportEditor.chairmanSnilsLabel")'
        :model-value='editsValue.signer.snils || ""'
        readonly
        disabled
        mono
      )
      BaseInput(
        :label='$t("reports.zeroReportEditor.chairmanInnLabel")'
        :model-value='editsValue.signer.inn || ""'
        readonly
        disabled
        mono
      )

    .fields-grid(v-if='needs.sfrExtras')
      BaseInput(
        :label='$t("reports.zeroReportEditor.pfrRegNumberLabel")'
        :model-value='editsValue.signer.pfrRegNumber || ""'
        readonly
        disabled
        mono
      )
      BaseInput(
        :label='$t("reports.zeroReportEditor.signerPositionLabel")'
        :model-value='editsValue.signer.chairmanPosition || ""'
        readonly
        disabled
      )
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { BaseInput } from '@coopenomics/ui-kit'
import type { IReportType } from 'src/entities/Report'
import { t } from '../../i18n'
import { cloneEdits } from 'app/extensions/reports/shared/lib/clone-edits'

type SignerType = 'chairman' | 'representative'

interface ZeroReportEdits {
  header: {
    idFile: string
    versProgram: string
    docDate: string
    reportYear: number
    period: number | null
    correctionNumber: number
  }
  organization: {
    orgName: string
    inn: string
    kpp: string
    oktmo: string | null
    okved: string | null
    okfs: string | null
    okopf: string | null
    okpo: string | null
    ogrn: string | null
    address: string | null
    phone: string | null
  }
  signer: {
    type: SignerType
    lastName: string
    firstName: string
    middleName: string | null
    repDoc: string | null
    snils: string | null
    inn: string | null
    sfrRegNumber: string | null
    pfrRegNumber: string | null
    chairmanPosition: string | null
  }
}

const editsModel = defineModel<ZeroReportEdits | null>('edits', { required: true })

const props = defineProps<{
  reportType: IReportType
  fieldErrors?: Record<string, string[]>
}>()

const emit = defineEmits<{
  (e: 'dirty', path: string): void
}>()

const editsValue = computed(() => editsModel.value)

const signerTypeOptions = [
  { label: t('reports.zeroReportEditor.signerType.chairman'), value: 'chairman' },
  { label: t('reports.zeroReportEditor.signerType.representative'), value: 'representative' },
]

const headerTitle = computed(() => {
  const titles: Record<string, string> = {
    NDFL6: t('reports.zeroReportEditor.reportTitle.ndfl6'),
    RSV: t('reports.zeroReportEditor.reportTitle.rsv'),
    PSV: t('reports.zeroReportEditor.reportTitle.psv'),
    FSS4: t('reports.zeroReportEditor.reportTitle.fss4'),
    DUSN: t('reports.zeroReportEditor.reportTitle.dusn'),
    UUSN: t('reports.zeroReportEditor.reportTitle.uusn'),
    UV_VZNOSY: t('reports.zeroReportEditor.reportTitle.uvVznosy'),
    UV_NDFL: t('reports.zeroReportEditor.reportTitle.uvNdfl'),
  }
  return titles[props.reportType] ?? props.reportType
})

const periodKind = computed<'quarter' | 'month' | 'semi-month' | 'none'>(() => {
  switch (props.reportType) {
    case 'NDFL6':
    case 'RSV':
    case 'UUSN':
    case 'FSS4':
      return 'quarter'
    case 'PSV':
    case 'UV_VZNOSY':
      return 'month'
    case 'UV_NDFL':
      return 'semi-month'
    default:
      return 'none'
  }
})

const periodLabel = computed(() => {
  if (periodKind.value === 'quarter') return t('reports.zeroReportEditor.periodLabel.quarter')
  if (periodKind.value === 'semi-month') return t('reports.zeroReportEditor.periodLabel.semiMonth')
  return t('reports.zeroReportEditor.periodLabel.month')
})

const periodMax = computed(() => {
  if (periodKind.value === 'quarter') return 4
  if (periodKind.value === 'semi-month') return 24
  return 12
})

const needs = computed(() => ({
  oktmo: ['NDFL6', 'DUSN', 'UUSN', 'UV_VZNOSY', 'UV_NDFL'].includes(props.reportType),
  snils: props.reportType === 'PSV',
  sfrExtras: props.reportType === 'FSS4',
}))

function msgFor(path: string): string {
  return props.fieldErrors?.[path]?.[0] ?? ''
}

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
  editsModel.value = next as unknown as ZeroReportEdits
  emit('dirty', path)
}

function clampInt(v: unknown, min: number, max: number): number {
  const n = Number(v ?? 0)
  if (!Number.isFinite(n)) return min
  return Math.max(min, Math.min(max, Math.round(n)))
}
</script>

<style scoped lang="scss">
.zero-editor {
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

.org-name {
  margin-bottom: var(--p-3);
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
</style>
