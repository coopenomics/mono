<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { FailAlert, SuccessAlert } from 'src/shared/api'
import { useSessionStore } from 'src/entities/Session'
import { OperatorBranchBar, useOperatorBranchStore } from 'src/entities/OperatorBranch'
import { useManageTrusted } from 'src/features/Branch/ManageTrusted'
import { BaseBadge, BaseButton, BaseDialog, BaseTable, EmptyState } from '@coopenomics/ui-kit';
import type { BaseBadgeVariant, BaseTableColumn } from '@coopenomics/ui-kit';
import { PageHint } from 'src/shared/ui/domain'
import { UserSearchSelector } from 'src/shared/ui'
import { t as i18nT } from 'src/shared/i18n';

/**
 * Стол ПВЗ → «Доверенные лица». Председатель кооперативного участка (trustee)
 * добавляет и снимает доверенных лиц своего КУ — они получают те же
 * операционные права по Столу ПВЗ (приёмка, выдача, маркировка, склад).
 *
 * Активный КУ берётся из общего контекста оператора (entities/OperatorBranch),
 * коды участков в UI не показываются. Список доверенных и ФИО приходят из
 * core-карточки КУ (доступна председателю/совету); правки гейтятся
 * `isChairman` — это совпадает с auth core-мутаций addtrusted/deltrusted.
 */

const route = useRoute()
const session = useSessionStore()
const store = useOperatorBranchStore()
const { addTrusted, deleteTrusted } = useManageTrusted()

const coopname = computed(() => String(route.params.coopname ?? ''))
const canManage = computed(() => session.isChairman ?? false)

// Колонка действий появляется только у председателя: снимать доверенных может
// он один, а пустой столбец у остальных только съедал бы ширину.
const columns = computed<BaseTableColumn<PersonRow>[]>(() => [
  { key: 'name', label: i18nT('marketplace.operatorTrustedPersonsPage.column.person'), width: '320px', sortable: true, field: 'name' },
  { key: 'account', label: i18nT('marketplace.operatorTrustedPersonsPage.column.account'), width: '200px', sortable: true, field: 'username' },
  { key: 'role', label: i18nT('marketplace.operatorTrustedPersonsPage.column.role'), width: '190px', sortable: true, field: 'isTrustee' },
  ...(canManage.value
    ? [{ key: 'actions', label: i18nT('marketplace.operatorTrustedPersonsPage.column.actions'), width: '130px' } as BaseTableColumn<PersonRow>]
    : []),
])

const active = computed(() => store.activeBranch)
const branch = computed(() => active.value?.branch ?? null)

interface PersonRow {
  username: string
  name: string
  isTrustee: boolean
}

function personName(p: { first_name?: string; last_name?: string; middle_name?: string; username: string }): string {
  const full = [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ').trim()
  return full || p.username
}

const rows = computed<PersonRow[]>(() => {
  const b = branch.value
  if (!b) return []
  if (!b.trustee) return []
  const out: PersonRow[] = [{ username: b.trustee.username, name: personName(b.trustee), isTrustee: true }]
  for (const t of b.trusted ?? []) {
    out.push({ username: t.username, name: personName(t), isTrustee: false })
  }
  return out
})

const trustedCount = computed(() => rows.value.filter((r) => !r.isTrustee).length)

function roleBadge(row: PersonRow): { label: string; variant: BaseBadgeVariant } {
  return row.isTrustee
    ? { label: i18nT('marketplace.operatorTrustedPersonsPage.roleChairman'), variant: 'pos' }
    : { label: i18nT('marketplace.operatorTrustedPersonsPage.roleTrusted'), variant: 'neutral' }
}

// ─── Добавление ───
// Аккаунт выбирается поиском по ФИО (UserSearchSelector) — как при выборе
// председателя/секретаря собрания; в модели остаётся username выбранного пайщика.
// Селектор может обнулить значение (undefined) при очистке — отсюда `?.`.
const newUsername = ref<string | undefined>('')
const adding = ref(false)
const canAdd = computed(() => !!newUsername.value?.trim() && !!store.activeBraname && canManage.value)

async function onAdd(): Promise<void> {
  if (!canAdd.value || !store.activeBraname) return
  adding.value = true
  try {
    await addTrusted({
      coopname: coopname.value,
      braname: store.activeBraname,
      trusted: newUsername.value!.trim(),
    })
    SuccessAlert(i18nT('marketplace.operatorTrustedPersonsPage.addSuccess'))
    newUsername.value = ''
    await store.load(coopname.value)
  } catch (e) {
    FailAlert(e, i18nT('marketplace.operatorTrustedPersonsPage.addError'))
  } finally {
    adding.value = false
  }
}

// ─── Удаление ───
const removeTarget = ref<PersonRow | null>(null)
const removeOpen = ref(false)
const removing = ref(false)

function askRemove(row: PersonRow): void {
  removeTarget.value = row
  removeOpen.value = true
}

async function onRemove(): Promise<void> {
  const target = removeTarget.value
  if (!target || !store.activeBraname) return
  removing.value = true
  try {
    await deleteTrusted({
      coopname: coopname.value,
      braname: store.activeBraname,
      trusted: target.username,
    })
    SuccessAlert(i18nT('marketplace.operatorTrustedPersonsPage.removeSuccess'))
    removeOpen.value = false
    removeTarget.value = null
    await store.load(coopname.value)
  } catch (e) {
    FailAlert(e, i18nT('marketplace.operatorTrustedPersonsPage.removeError'))
  } finally {
    removing.value = false
  }
}

onMounted(() => {
  void store.ensureLoaded(coopname.value)
})
</script>

<template lang="pug">
q-page.trusted
  OperatorBranchBar

  EmptyState(
    v-if='store.loaded && !store.isOperator',
    :title='$t("marketplace.operatorTrustedPersonsPage.notOperatorTitle")',
    :body='$t("marketplace.operatorTrustedPersonsPage.notOperatorBody")'
  )
    template(#icon)
      q-icon(name='group_off', size='48px')

  template(v-else)
    PageHint(storage-key='mp:operator-trusted:banner-dismissed')
      | {{ $t('marketplace.operatorTrustedPersonsPage.introText1') }}
      | {{ $t('marketplace.operatorTrustedPersonsPage.introText2') }}
      | {{ $t('marketplace.operatorTrustedPersonsPage.introText3') }}
      | {{ $t('marketplace.operatorTrustedPersonsPage.introText4') }}

    .trusted__add(v-if='canManage')
      UserSearchSelector.trusted__add-input(
        v-model='newUsername',
        :label='$t("marketplace.operatorTrustedPersonsPage.searchLabel")',
        outlined,
        dense
      )
      BaseButton(
        variant='primary',
        :loading='adding',
        :disabled='!canAdd',
        @click='onAdd'
      )
        template(#icon-left)
          q-icon(name='person_add', size='16px')
        | {{ $t('common.action.add') }}

    .banner.banner--info(v-else-if='!branch')
      q-icon.banner__icon(name='info', size='18px')
      .banner__body
        | {{ $t('marketplace.operatorTrustedPersonsPage.listVisibilityHint') }}

    .trusted__counter(v-if='rows.length')
      | {{ $t('marketplace.operatorTrustedPersonsPage.countLabel', { count: trustedCount }) }}

    BaseTable(
      v-if='!store.loaded || rows.length',
      :columns='columns',
      :rows='rows',
      row-key='username',
      hover,
      :loading='!store.loaded',
      min-width='860px',
      sort-by='role'
    )
      template(#cell-name='{ row }')
        .trusted__name {{ row.name }}
      template(#cell-account='{ row }')
        span.trusted__acc {{ row.username }}
      template(#cell-role='{ row }')
        BaseBadge(:variant='roleBadge(row).variant') {{ roleBadge(row).label }}
      template(#cell-actions='{ row }')
        BaseButton(
          v-if='!row.isTrustee',
          variant='ghost',
          icon-only,
          size='sm',
          :aria-label='$t("marketplace.operatorTrustedPersonsPage.removeAction")',
          @click='askRemove(row)'
        )
          template(#icon-left)
            q-icon(name='person_remove', size='18px')
        span.trusted__dash(v-else) —

    EmptyState(
      v-else-if='store.loaded && branch',
      :title='$t("marketplace.operatorTrustedPersonsPage.emptyTitle")',
      :body='$t("marketplace.operatorTrustedPersonsPage.emptyBody")'
    )
      template(#icon)
        q-icon(name='group', size='48px')

  BaseDialog(
    v-model='removeOpen',
    :title='$t("marketplace.operatorTrustedPersonsPage.removeAction")',
    size='sm'
  )
    .trusted__confirm(v-if='removeTarget')
      | {{ $t('marketplace.operatorTrustedPersonsPage.removeConfirmText', { name: removeTarget.name }) }}
      | {{ $t('marketplace.operatorTrustedPersonsPage.removeConfirmHint') }}
    template(#footer)
      BaseButton(variant='ghost', :disabled='removing', @click='removeOpen = false') {{ $t('common.action.cancel') }}
      BaseButton(variant='primary', :loading='removing', @click='onRemove')
        template(#icon-left)
          q-icon(name='person_remove', size='16px')
        | {{ $t('marketplace.operatorTrustedPersonsPage.removeConfirmSubmit') }}
</template>

<style scoped lang="scss">
.trusted {
  padding: var(--p-6, 24px);
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);

  &__add {
    display: flex;
    align-items: center;
    gap: var(--p-3, 12px);
  }

  &__add-input {
    max-width: 280px;
    width: 100%;
  }

  &__counter {
    color: var(--p-ink-3);
    font-size: 0.875rem;
  }

  &__name {
    font-weight: 600;
  }

  &__acc {
    font-family: var(--font-mono);
    font-size: 0.8125rem;
    color: var(--p-ink-3);
  }

  &__dash {
    color: var(--p-ink-3);
  }

  &__confirm {
    color: var(--p-ink-2);
    line-height: 1.5;
  }
}

.table {
  table-layout: fixed;
  min-width: 720px;
}
.table-scroll {
  overflow-x: auto;
}
.col-acc {
  width: 200px;
}
.col-role {
  width: 180px;
}
.col-action {
  width: 120px;
  text-align: right;
}

@media (max-width: 768px) {
  .trusted {
    padding: var(--p-4, 16px);
  }
  .trusted__add {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
