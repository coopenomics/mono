<template lang="pug">
//- Содержание процесса прямо на --p-surface без вложенной рамки-карточки.
//- Шапка: слева статус, название, подзаголовок и переходы; справа крупная
//- сумма с подписью. Ниже — двухколоночные факты и состав процесса.
.process-content
  .process-content__head
    .process-content__cover(v-if='content.image_url')
      img(:src='content.image_url', :alt='content.title')

    .process-content__main
      .process-content__top(v-if='content.status || content.links?.length')
        BaseBadge(v-if='content.status', variant='info') {{ content.status }}
        BaseButton(
          v-for='link in content.links'
          :key='link.path'
          variant='secondary'
          size='sm'
          @click='open(link.path)'
        ) {{ link.label }}
      .process-content__title(v-if='content.title') {{ content.title }}
      .process-content__meta(v-if='content.subtitle') {{ content.subtitle }}

    .process-content__money(v-if='content.amount')
      .process-content__amount {{ formatAsset2Digits(content.amount) }}
      .process-content__caption(v-if='content.amount_label') {{ content.amount_label }}

  ProcessFacts.process-content__section(v-if='content.facts.length', :facts='content.facts')

  .process-content__section(v-if='lines.length')
    h4.process-content__section-title {{ $t('process.processContentCard.linesTitle') }}
    BaseTable.process-content__lines(:columns='lineColumns', :rows='lines', row-key='key')
      template(#cell-amount='{ row }') {{ row.amount ? formatAsset2Digits(row.amount) : '—' }}
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { BaseBadge, BaseButton, BaseTable } from '@coopenomics/ui-kit'
import type { BaseTableColumn } from '@coopenomics/ui-kit'
import { formatAsset2Digits } from 'src/shared/lib/utils'
import { t } from 'src/shared/i18n'
import type { IProcessContent } from 'src/entities/Process'
import ProcessFacts from './ProcessFacts.vue'

const props = defineProps<{
  /** Кооператив: путь перехода считается от его стола. */
  coopname: string
  /** Содержание процесса, как его описало приложение процесса. */
  content: NonNullable<IProcessContent>
}>()

const router = useRouter()

const lineColumns: BaseTableColumn[] = [
  { key: 'label', label: t('process.processContentCard.column.operation') },
  { key: 'subject', label: t('process.processContentCard.column.subject'), nowrap: true },
  { key: 'amount', label: t('process.processContentCard.column.amount'), align: 'right', numeric: true, nowrap: true },
]

const lines = computed(() =>
  (props.content.lines ?? []).map((line, index) => ({ ...line, key: String(index), subject: line.subject ?? '—' })),
)

// Приложение задаёт путь без кооператива: «/market-admin/orders/<id>».
function open(path: string): void {
  void router.push(`/${props.coopname}${path}`)
}
</script>

<style scoped lang="scss">
.process-content {
  display: flex;
  flex-direction: column;
}

.process-content__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-5);
  flex-wrap: wrap;
}

.process-content__cover {
  flex: none;
  width: 52px;
  height: 52px;
  border-radius: var(--p-r-md);
  overflow: hidden;
  background: var(--p-surface-2);

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.process-content__main {
  flex: 1 1 260px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.process-content__top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.process-content__title {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
  line-height: 1.35;
}

.process-content__meta {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.process-content__money {
  text-align: right;
  flex: none;
  margin-left: auto;
}

.process-content__amount {
  font-size: var(--p-fs-h1);
  line-height: var(--p-lh-h1);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.process-content__caption {
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.process-content__section {
  margin-top: var(--p-4);
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
}

.process-content__section-title {
  margin: 0 0 var(--p-3);
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}

.process-content__lines :deep(td) {
  font-size: var(--p-fs-body-sm);
}
</style>
