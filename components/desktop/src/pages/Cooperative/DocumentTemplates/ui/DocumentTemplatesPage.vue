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
    BaseTable.tpl-desktop(:columns='baseColumns', :rows='[]', row-key='registry_id', loading)
    .tpl-mobile
      span.skel.tpl-card__skel(v-for='i in 5', :key='i')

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

      //- Десктоп: чистая 4-колоночная таблица без повтора редакций и лишних кнопок.
      BaseTable.tpl-desktop(
        :columns='tableColumnsFor(group)',
        :rows='group.rows',
        row-key='registry_id',
        :mobile-cards='false',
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
        template(#cell-edition='{ row }')
          .document-templates__edition
            span {{ editionHeadline(row) }}
            span.t-sm.t-muted(v-if='editionSubline(row)') {{ editionSubline(row) }}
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
            q-spinner(v-else-if='opening === row.registry_id', color='primary', size='18px')
            q-icon.document-templates__chevron(
              v-else-if='canOpenRow(row)',
              name='chevron_right',
              size='20px',
              @click='openTemplateViewer(row)'
            )

      //- Телефон (<= 600px): лёгкие карточки без дублирования подписей колонок и лишних кнопок.
      .tpl-mobile
        .tpl-card(
          v-for='row in group.rows',
          :key='row.registry_id',
          :class='{ "tpl-card--clickable": canOpenRow(row) }',
          @click='openTemplateViewer(row)'
        )
          .tpl-card__head
            .tpl-card__check(v-if='session.isChairman && needsCouncil(row)', @click.stop)
              BaseCheckbox(
                :model-value='selectedIds.has(row.registry_id)',
                :aria-label='$t("cooperative.documentTemplatesPage.selectRowAriaLabel")',
                @update:model-value='(val) => toggleRow(row.registry_id, Boolean(val))'
              )
            .tpl-card__title {{ row.title }}
          .tpl-card__meta {{ mobileMetaLine(row) }}
          .tpl-card__foot
            BaseBadge(:variant='stateView(row).variant') {{ stateView(row).label }}
            .tpl-card__right(@click.stop)
              BaseButton(
                v-if='row.state === DocumentApprovalState.Pending',
                variant='secondary',
                size='sm',
                @click='goToAgenda'
              )
                template(#icon-left)
                  q-icon(name='how_to_vote', size='16px')
                | {{ $t('cooperative.documentTemplatesPage.toAgendaLabel') }}
              q-spinner(v-else-if='opening === row.registry_id', color='primary', size='16px')
              q-icon.document-templates__chevron(
                v-else-if='canOpenRow(row)',
                name='chevron_right',
                size='20px',
                @click='openTemplateViewer(row)'
              )

  BaseDialog(v-model='viewer.open', :title='viewer.title', size='xl')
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
      .document-templates__viewer-doc(v-if='viewerAggregate')
        BaseDocument(:document-aggregate='viewerAggregate')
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
import { signDocument } from 'src/shared/lib/document';
import { api } from '../api';
import { DOCUMENT_TEMPLATES_LIVE_TABLES } from '../model';
import { useLiveReload } from 'src/shared/lib/realtime';
import {
  DocumentApprovalState,
  DocumentTemplateEdition,
  KIND_LABEL,
  STATE_VIEW,
  groupTemplatesForProposal,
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
}>({
  open: false,
  loading: false,
  row: null,
  edition: DocumentTemplateEdition.Current,
  title: '',
  html: '',
});

let viewerRequestId = 0;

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
  { key: 'edition', label: i18nT('cooperative.documentTemplatesPage.column.edition'), width: '240px' },
  { key: 'state', label: i18nT('cooperative.documentTemplatesPage.column.state'), width: '150px', nowrap: true },
  { key: 'actions', label: '', width: '130px', align: 'right', nowrap: true },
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

/** Краткая строка редакции без повтора одинаковых номеров. */
const editionHeadline = (row: IDocumentTemplate): string => {
  if (row.approved_version && row.current_version && row.approved_version !== row.current_version) {
    return i18nT('cooperative.documentTemplatesPage.editionUpgradeShort', {
      approved: row.approved_version,
      current: row.current_version,
    });
  }
  const version = row.approved_version ?? row.current_version;
  return version
    ? i18nT('cooperative.documentTemplatesPage.editionShort', { version })
    : i18nT('cooperative.documentTemplatesPage.notOnChainLabel');
};

const editionSubline = (row: IDocumentTemplate): string => {
  if (row.approved_version) {
    return i18nT('cooperative.documentTemplatesPage.approvedProtocolShort', {
      decisionId: row.approved_decision_id,
      approvedAt: formatApprovedAt(row.approved_at),
    });
  }
  if (row.state === DocumentApprovalState.NotRequired) return '';
  return i18nT('cooperative.documentTemplatesPage.neverApprovedLabel');
};

const mobileMetaLine = (row: IDocumentTemplate): string => {
  const parts = [KIND_LABEL[row.kind] ?? row.kind, editionHeadline(row)];
  if (row.approved_version) {
    parts.push(
      i18nT('cooperative.documentTemplatesPage.approvedProtocolShort', {
        decisionId: row.approved_decision_id,
        approvedAt: formatApprovedAt(row.approved_at),
      }),
    );
  }
  return parts.filter(Boolean).join(' · ');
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

  const grouped = groupTemplatesForProposal(items);
  try {
    proposingBatch.value = mode;
    let proposedCount = 0;
    for (const batch of grouped) {
      const registryIds = batch.templates.map((t) => t.registry_id);
      const prepared = await api.prepareDocumentApproval({
        coopname: info.coopname,
        registry_ids: registryIds,
      });
      if (!prepared.already_pending) {
        if (!prepared.project_id || !prepared.document) {
          throw new Error(i18nT('cooperative.documentTemplatesPage.prepareDocumentMissing'));
        }
        const signedDocument = await signDocument(prepared.document, session.username);
        await api.proposeDocumentApproval({
          coopname: info.coopname,
          registry_ids: registryIds,
          project_id: prepared.project_id,
          document: signedDocument,
        });
      }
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
  const requestId = ++viewerRequestId;
  viewer.loading = true;
  viewer.edition = edition;
  viewer.html = '';
  try {
    const blank = await api.loadDocumentTemplateBlank({
      coopname: info.coopname,
      registry_id: row.registry_id,
      edition,
    });
    if (requestId !== viewerRequestId) return;
    const version =
      edition === DocumentTemplateEdition.Approved ? row.approved_version : row.current_version;
    viewer.title = i18nT('cooperative.documentTemplatesPage.viewerTitle', {
      blankTitle: blank.title,
      version,
    });
    viewer.html = blank.html;
  } catch (e: unknown) {
    if (requestId !== viewerRequestId) return;
    viewer.html = '';
    FailAlert(e);
  } finally {
    if (requestId === viewerRequestId) {
      viewer.loading = false;
    }
  }
};

const openTemplateViewer = async (row: IDocumentTemplate): Promise<void> => {
  if (!canOpenRow(row)) return;
  const preferredEdition =
    row.state === DocumentApprovalState.Approved && row.approved_version
      ? DocumentTemplateEdition.Approved
      : DocumentTemplateEdition.Current;
  viewer.row = row;
  viewer.title = row.title;
  viewer.html = '';
  viewer.edition = preferredEdition;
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
  gap: 2px;
}

.document-templates__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--p-2, 8px);
}

.document-templates__chevron {
  color: var(--p-ink-3);
  cursor: pointer;
}

.document-templates__viewer-switch {
  display: flex;
  justify-content: flex-end;
  margin-bottom: var(--p-4, 16px);
}

/* Внутри BaseDialog бланк уже лежит в карточке диалога: снимаем вторую
   рамку и избыточные поля листа, чтобы не было рамки-в-рамке. */
.document-templates__viewer-doc :deep(.base-document) {
  border: none !important;
  box-shadow: none !important;
  background: transparent !important;
}

.document-templates__viewer-doc :deep(.base-document__sheet) {
  padding: var(--p-2, 8px) var(--p-3, 12px) var(--p-4, 16px) !important;
}

/* ─── Десктоп таблица vs мобильные карточки ─────────────────────────────── */
.tpl-mobile {
  display: none;
}

@media (max-width: 600px) {
  .tpl-desktop {
    display: none;
  }

  .tpl-mobile {
    display: flex;
    flex-direction: column;
    gap: var(--p-2, 8px);
  }
}

.tpl-card {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
  padding: var(--p-3, 12px) var(--p-4, 16px);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md, 12px);
}

.tpl-card--clickable {
  cursor: pointer;
}

.tpl-card--clickable:active {
  background: var(--p-surface-2);
}

.tpl-card__head {
  display: flex;
  align-items: flex-start;
  gap: var(--p-2, 8px);
}

.tpl-card__check {
  flex-shrink: 0;
  margin-top: -2px;
}

.tpl-card__title {
  flex: 1 1 auto;
  min-width: 0;
  font-size: var(--p-fs-body, 14px);
  font-weight: 600;
  line-height: 1.35;
  color: var(--p-ink);
  overflow-wrap: break-word;
}

.tpl-card__meta {
  font-size: var(--p-fs-body-sm, 13px);
  line-height: 1.45;
  color: var(--p-ink-2);
}

.tpl-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2, 8px);
  margin-top: var(--p-1, 4px);
}

.tpl-card__right {
  display: inline-flex;
  align-items: center;
}

.tpl-card__skel {
  display: block;
  width: 100%;
  height: 92px;
  border-radius: var(--p-r-md, 12px);
}
</style>
