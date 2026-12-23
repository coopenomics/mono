<template lang="pug">
q-page.document-templates
  //- Главные действия председателя — в правом верхнем углу топбара.
  Teleport(v-if='session.isChairman && pendingTemplates.length > 0', to='#header-actions-host', defer)
    BaseButton(
      v-if='selectedTemplates.length > 0',
      variant='primary',
      size='sm',
      :loading='proposingBatch === "selected"',
      :disabled='proposingBatch !== null',
      @click='proposeSelected'
    )
      template(#icon-left)
        q-icon(name='gavel', size='16px')
      | {{ $t('cooperative.documentTemplatesPage.proposeSelectedLabel', { count: selectedTemplates.length }) }}
    BaseButton(
      :variant='selectedTemplates.length > 0 ? "secondary" : "primary"',
      size='sm',
      :loading='proposingBatch === "all"',
      :disabled='proposingBatch !== null',
      @click='proposeAll'
    )
      template(#icon-left)
        q-icon(name='gavel', size='16px')
      | {{ $t('cooperative.documentTemplatesPage.approveAllLabel', { count: pendingTemplates.length }) }}

  .banner.banner--info.q-mb-lg
    q-icon.banner__icon(name='info', size='20px')
    .banner__body
      | {{ $t('cooperative.documentTemplatesPage.bannerLine1') }}
      | {{ $t('cooperative.documentTemplatesPage.bannerLine2') }}
      | {{ $t('cooperative.documentTemplatesPage.bannerLine3') }}

  template(v-if='firstLoad')
    BaseTable(:columns='baseColumns', :rows='[]', row-key='registry_id', loading)

  template(v-else-if='!groups.length')
    EmptyState(:title='$t("cooperative.documentTemplatesPage.emptyTitle")', :body='$t("cooperative.documentTemplatesPage.emptyBody")')
      template(#icon)
        q-icon(name='description', size='40px')

  template(v-else)
    section.document-templates__group(v-for='group in groups', :key='group.owner')
      .document-templates__group-head
        .document-templates__group-title-row
          h3.document-templates__group-title {{ group.title }}
          BaseBadge(v-if='groupPendingRows(group).length > 0', variant='warn') {{ groupPendingRows(group).length }}
        BaseButton(
          v-if='session.isChairman && groupPendingRows(group).length > 1',
          variant='ghost',
          size='sm',
          @click='toggleGroupSelection(group)'
        ) {{ isGroupFullySelected(group) ? $t('cooperative.documentTemplatesPage.clearGroupSelectionLabel') : $t('cooperative.documentTemplatesPage.selectGroupAllLabel') }}

      BaseTable(
        :columns='tableColumnsFor(group)',
        :rows='group.rows',
        row-key='registry_id',
        :clickable-rows='canOpenRow',
        @row-click='openTemplateViewer'
      )
        template(#cell-select='{ row }')
          .document-templates__check(v-if='needsCouncil(row)', @click.stop)
            BaseCheckbox(
              :model-value='selectedIds.has(row.registry_id)',
              :aria-label='$t("cooperative.documentTemplatesPage.selectRowAriaLabel")',
              @update:model-value='(val) => toggleRow(row.registry_id, Boolean(val))'
            )
        template(#cell-title='{ row }')
          .document-templates__title
            span.text-weight-medium {{ row.title }}
            span.t-sm.t-muted {{ KIND_LABEL[row.kind] ?? row.kind }}
        template(#cell-approved='{ row }')
          .document-templates__edition(v-if='row.approved_version')
            span {{ $t('cooperative.documentTemplatesPage.approvedVersionLabel', { version: row.approved_version }) }}
            span.t-sm.t-muted {{ $t('cooperative.documentTemplatesPage.approvedProtocolLabel', { decisionId: row.approved_decision_id, approvedAt: formatApprovedAt(row.approved_at) }) }}
          span.t-sm.t-muted(v-else-if='row.state === DocumentApprovalState.NotRequired') {{ $t('cooperative.documentTemplatesPage.approvalNotRequiredLabel') }}
          span.t-sm.t-muted(v-else) {{ $t('cooperative.documentTemplatesPage.neverApprovedLabel') }}
        template(#cell-current_version='{ row }')
          span(v-if='row.current_version') {{ $t('cooperative.documentTemplatesPage.currentVersionLabel', { version: row.current_version }) }}
          span.t-sm.t-muted(v-else) {{ $t('cooperative.documentTemplatesPage.notOnChainLabel') }}
        template(#cell-state='{ row }')
          BaseBadge(:variant='stateView(row).variant') {{ stateView(row).label }}
        template(#cell-actions='{ row }')
          .document-templates__actions(@click.stop)
            BaseButton(
              v-if='row.state === DocumentApprovalState.Pending',
              variant='secondary',
              size='sm',
              @click='goToAgenda'
            )
              template(#icon-left)
                q-icon(name='how_to_vote', size='16px')
              | {{ $t('cooperative.documentTemplatesPage.toAgendaLabel') }}
            BaseButton(
              v-else-if='canOpenRow(row)',
              variant='secondary',
              size='sm',
              :loading='opening === row.registry_id',
              @click='openTemplateViewer(row)'
            )
              template(#icon-left)
                q-icon(name='description', size='16px')
              | {{ $t('cooperative.documentTemplatesPage.openButtonLabel') }}

  BaseDialog(v-model='viewer.open', :title='viewer.title', maximized)
    .document-templates__viewer-switch(v-if='viewerEditionOptions.length > 1')
      BaseSegmented(
        :model-value='viewer.edition',
        :options='viewerEditionOptions',
        @update:model-value='onSwitchViewerEdition'
      )
    div(v-if='viewer.loading')
      q-skeleton.q-mb-md.rounded-borders(type='rect', height='240px')
      q-skeleton.rounded-borders(type='rect', height='120px')
    template(v-else)
      //- Бланк показывается тем же компонентом, что и подписанные документы в
      //- реестре: стили шаблона живут в shadow DOM, как в PDF. Хэшей и подписей
      //- у бланка нет — агрегат минимальный, блок подписей скрыт.
      BaseDocument(v-if='viewerAggregate', :document-aggregate='viewerAggregate')
      .t-sm.t-muted.q-mt-md(v-if='viewer.text_hash')
        | {{ $t('cooperative.documentTemplatesPage.textHashLabel') }}
        |
        span.t-mono-sm {{ viewer.text_hash }}
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { uiLocale, t as i18nT } from 'src/shared/i18n';
import { useRouter } from 'vue-router';
import {
  BaseBadge,
  BaseButton,
  BaseCheckbox,
  BaseDialog,
  BaseSegmented,
  BaseTable,
  EmptyState,
} from '@coopenomics/ui-kit';
import type { BaseTableColumn } from '@coopenomics/ui-kit';
import { BaseDocument } from 'src/shared/ui/BaseDocument';
import type { IDocumentAggregate } from 'src/entities/Document/model';
import { useConfirm, useFirstLoad } from 'src/shared/lib/composables';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useSystemStore } from 'src/entities/System/model';
import { useSessionStore } from 'src/entities/Session';
import { api } from '../api';
import { DOCUMENT_TEMPLATES_LIVE_TABLES } from '../model';
import { useLiveReload } from 'src/shared/lib/realtime';
import {
  DocumentApprovalState,
  DocumentTemplateEdition,
  KIND_LABEL,
  STATE_VIEW,
  groupTemplatesByExtension,
  needsCouncil,
  ownerLabel,
  type IDocumentTemplate,
  type IDocumentTemplateEdition,
} from '../model';

interface ITemplateGroup {
  owner: string;
  title: string;
  rows: IDocumentTemplate[];
}

const emit = defineEmits<{ changed: [] }>();

const { info } = useSystemStore();
const session = useSessionStore();
const router = useRouter();
const { confirm } = useConfirm();

const loading = ref(false);
const firstLoad = useFirstLoad(loading);
const templates = ref<IDocumentTemplate[]>([]);
const proposingBatch = ref<'selected' | 'all' | null>(null);
const opening = ref<number | null>(null);
const selectedIds = ref<Set<number>>(new Set());

const viewer = reactive<{
  open: boolean;
  loading: boolean;
  row: IDocumentTemplate | null;
  edition: IDocumentTemplateEdition;
  title: string;
  html: string;
  text_hash: string;
}>({
  open: false,
  loading: false,
  row: null,
  edition: DocumentTemplateEdition.Current,
  title: '',
  html: '',
  text_hash: '',
});

const viewerAggregate = computed(() =>
  viewer.html
    ? ({
        rawDocument: { html: viewer.html, meta: { title: viewer.title } },
        document: { doc_hash: '', signatures: [] },
      } as unknown as IDocumentAggregate)
    : null,
);

const viewerEditionOptions = computed(() => {
  const row = viewer.row;
  if (!row || !row.approved_version || !row.current_version) return [];
  if (row.approved_version === row.current_version) return [];
  return [
    {
      value: DocumentTemplateEdition.Approved,
      label: i18nT('cooperative.documentTemplatesPage.editionApprovedShort', { version: row.approved_version }),
    },
    {
      value: DocumentTemplateEdition.Current,
      label: i18nT('cooperative.documentTemplatesPage.editionCurrentShort', { version: row.current_version }),
    },
  ];
});

const baseColumns: BaseTableColumn<IDocumentTemplate>[] = [
  { key: 'title', label: i18nT('cooperative.documentTemplatesPage.column.title') },
  { key: 'approved', label: i18nT('cooperative.documentTemplatesPage.column.approved'), width: '220px' },
  { key: 'current_version', label: i18nT('cooperative.documentTemplatesPage.column.currentVersion'), width: '165px', nowrap: true },
  { key: 'state', label: i18nT('cooperative.documentTemplatesPage.column.state'), width: '150px', nowrap: true },
  { key: 'actions', label: i18nT('cooperative.documentTemplatesPage.column.actions'), width: '140px', align: 'right', nowrap: true },
];

const selectColumn: BaseTableColumn<IDocumentTemplate> = {
  key: 'select',
  label: '',
  width: '48px',
  align: 'center',
};

const tableColumnsFor = (group: ITemplateGroup): BaseTableColumn<IDocumentTemplate>[] =>
  session.isChairman && groupPendingRows(group).length > 0
    ? [selectColumn, ...baseColumns]
    : baseColumns;

/** Документы по владельцам: базовый набор кооператива первым, дальше приложения. */
const groups = computed<ITemplateGroup[]>(() => {
  const byOwner = new Map<string, IDocumentTemplate[]>();
  for (const item of templates.value) {
    const rows = byOwner.get(item.extension_name) ?? [];
    rows.push(item);
    byOwner.set(item.extension_name, rows);
  }
  return [...byOwner.entries()].map(([owner, rows]) => ({
    owner,
    title: ownerLabel(owner),
    rows: [...rows].sort((a, b) => a.order - b.order),
  }));
});

const pendingTemplates = computed(() => templates.value.filter(needsCouncil));

const selectedTemplates = computed(() =>
  pendingTemplates.value.filter((item) => selectedIds.value.has(item.registry_id)),
);

const groupPendingRows = (group: ITemplateGroup): IDocumentTemplate[] => group.rows.filter(needsCouncil);

const isGroupFullySelected = (group: ITemplateGroup): boolean => {
  const pending = groupPendingRows(group);
  return pending.length > 0 && pending.every((row) => selectedIds.value.has(row.registry_id));
};

const toggleRow = (registryId: number, checked: boolean): void => {
  const next = new Set(selectedIds.value);
  if (checked) next.add(registryId);
  else next.delete(registryId);
  selectedIds.value = next;
};

const toggleGroupSelection = (group: ITemplateGroup): void => {
  const pending = groupPendingRows(group);
  const next = new Set(selectedIds.value);
  if (isGroupFullySelected(group)) {
    for (const row of pending) next.delete(row.registry_id);
  } else {
    for (const row of pending) next.add(row.registry_id);
  }
  selectedIds.value = next;
};

const canOpenRow = (row: IDocumentTemplate): boolean =>
  Boolean(row.approved_version || row.current_version);

const stateView = (row: IDocumentTemplate) =>
  STATE_VIEW[row.state] ?? { label: row.state, variant: 'neutral' as const };

const formatApprovedAt = (value: string | null | undefined): string => {
  if (!value) return '______';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(uiLocale());
};

const load = async (silent = false) => {
  if (!info.coopname) return;
  try {
    if (!silent) loading.value = true;
    templates.value = await api.loadDocumentTemplates(info.coopname);
    // Очищаем выбор от документов, которые уже направлены в повестку или утверждены.
    const validIds = new Set(templates.value.filter(needsCouncil).map((item) => item.registry_id));
    const pruned = new Set([...selectedIds.value].filter((id) => validIds.has(id)));
    if (pruned.size !== selectedIds.value.size) selectedIds.value = pruned;
  } catch (e: unknown) {
    if (!silent) FailAlert(e);
  } finally {
    loading.value = false;
  }
};

const submitBatchProposal = async (
  items: IDocumentTemplate[],
  mode: 'selected' | 'all',
): Promise<void> => {
  if (!items.length || proposingBatch.value !== null) return;
  const confirmed = await confirm({
    title:
      mode === 'all'
        ? i18nT('cooperative.documentTemplatesPage.approveAllConfirmTitle')
        : i18nT('cooperative.documentTemplatesPage.proposeSelectedConfirmTitle'),
    message:
      mode === 'all'
        ? i18nT('cooperative.documentTemplatesPage.approveAllConfirmMessage', { count: items.length })
        : i18nT('cooperative.documentTemplatesPage.proposeSelectedConfirmMessage', { count: items.length }),
    confirmLabel: i18nT('cooperative.documentTemplatesPage.approveAllConfirmButton'),
  });
  if (!confirmed) return;

  const grouped = groupTemplatesByExtension(items);
  try {
    proposingBatch.value = mode;
    let proposedCount = 0;
    for (const batch of grouped) {
      await api.proposeDocumentApproval({
        coopname: info.coopname,
        registry_ids: batch.templates.map((t) => t.registry_id),
      });
      proposedCount += batch.templates.length;
    }
    selectedIds.value = new Set();
    SuccessAlert(
      proposedCount === 1
        ? i18nT('cooperative.documentTemplatesPage.proposeSuccess')
        : i18nT('cooperative.documentTemplatesPage.proposeMultiSuccess', { count: proposedCount }),
    );
    await load();
    emit('changed');
  } catch (e: unknown) {
    FailAlert(e);
    await load(true);
    emit('changed');
  } finally {
    proposingBatch.value = null;
  }
};

const proposeSelected = () => submitBatchProposal(selectedTemplates.value, 'selected');
const proposeAll = () => submitBatchProposal(pendingTemplates.value, 'all');

const loadViewerBlank = async (
  row: IDocumentTemplate,
  edition: IDocumentTemplateEdition,
): Promise<void> => {
  viewer.loading = true;
  try {
    const blank = await api.loadDocumentTemplateBlank({
      coopname: info.coopname,
      registry_id: row.registry_id,
      edition,
    });
    const version =
      edition === DocumentTemplateEdition.Approved ? row.approved_version : row.current_version;
    viewer.edition = edition;
    viewer.title = i18nT('cooperative.documentTemplatesPage.viewerTitle', {
      blankTitle: blank.title,
      version,
    });
    viewer.html = blank.html;
    viewer.text_hash = blank.text_hash;
  } catch (e: unknown) {
    FailAlert(e);
  } finally {
    viewer.loading = false;
  }
};

const openTemplateViewer = async (row: IDocumentTemplate): Promise<void> => {
  if (!canOpenRow(row)) return;
  const preferredEdition =
    row.state === DocumentApprovalState.Approved && row.approved_version
      ? DocumentTemplateEdition.Approved
      : DocumentTemplateEdition.Current;
  viewer.row = row;
  viewer.open = true;
  opening.value = row.registry_id;
  try {
    await loadViewerBlank(row, preferredEdition);
  } finally {
    opening.value = null;
  }
};

const onSwitchViewerEdition = (edition: string | number): void => {
  if (!viewer.row) return;
  void loadViewerBlank(viewer.row, edition as IDocumentTemplateEdition);
};

const goToAgenda = () => {
  void router.push({ name: 'agenda', params: { coopname: info.coopname } });
};

onMounted(() => load());

// Новая редакция платформы, вынос на совет и утверждение приходят по ленте
// изменений — реестр шаблонов перечитывается сам.
useLiveReload(DOCUMENT_TEMPLATES_LIVE_TABLES, () => load(true));
</script>

<style lang="scss" scoped>
.document-templates {
  padding: var(--p-6, 24px);
}

@media (max-width: 768px) {
  .document-templates {
    padding: var(--p-4, 16px);
  }
}

.document-templates__group + .document-templates__group {
  margin-top: var(--p-6, 24px);
}

.document-templates__group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3, 12px);
  margin-bottom: var(--p-3, 12px);
}

.document-templates__group-title-row {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2, 8px);
}

.document-templates__group-title {
  margin: 0;
  font-size: var(--p-fs-h3, 16px);
  font-weight: 600;
  line-height: var(--p-lh-h3, 1.35);
  color: var(--p-ink);
}

.document-templates__check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.document-templates__title {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
}

.document-templates__edition {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
}

.document-templates__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2, 8px);
}

.document-templates__viewer-switch {
  display: flex;
  justify-content: flex-end;
  margin-bottom: var(--p-4, 16px);
}
</style>
