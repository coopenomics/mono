<template lang="pug">
//- Содержание вопроса совета от приложения процесса через общий реестр
//- `processContentRegistry`: ядро запрашивает сведения по хэшу процесса
//- из метаданных заявления и рендерит единую карточку фактов. Для РИД
//- ниже показывается свёрнутая карточка; текст и диффы догружаются
//- лениво по клику на раскрытие (через `capitalResultPreview`).
.process-decision-info(v-if='resolved')
  ProcessContent(
    :coopname='coopname',
    :process-hash='resolved.hash',
    :process-type='resolved.processType'
  )

  BaseCard.process-decision-info__rid(v-if='isRidDecision', variant='flat')
    button.process-decision-info__rid-toggle(
      type='button',
      :aria-expanded='ridOpen',
      @click='toggleRid'
    )
      .process-decision-info__rid-icon
        q-icon(name='description', size='18px')
      .process-decision-info__rid-title {{ $t('questions.questionCard.ridTitle') }}
      q-icon.process-decision-info__rid-chevron(
        :name='ridOpen ? "expand_less" : "expand_more"',
        size='20px'
      )

    .process-decision-info__rid-body(v-if='ridOpen')
      .process-decision-info__rid-loading(v-if='ridLoading')
        q-linear-progress(indeterminate, color='primary', rounded)
        span.t-sm.t-muted {{ $t('questions.questionCard.ridLoading') }}

      .process-decision-info__rid-error(v-else-if='ridError')
        BaseBanner(variant='neg') {{ ridError }}
        .process-decision-info__rid-more
          BaseButton(variant='secondary', size='sm', @click='reloadRidPreview')
            | {{ $t('questions.questionCard.ridRetry') }}

      template(v-else-if='ridDocument')
        template(v-if='ridDocument.format === "v2"')
          .process-decision-info__rid-md(v-if='ridDocument.markdown')
            Editor(
              :model-value='ridDocument.markdown',
              :readonly='true',
              :min-height='0',
              :padded='false'
            )
          .process-decision-info__rid-diffs(v-if='ridDocument.diffHtmlBlocks.length || totalDiffBlocks > 0')
            .process-decision-info__rid-diff(
              v-for='(block, idx) in ridDocument.diffHtmlBlocks',
              :key='idx',
              v-html='sanitizeDocumentHtml(block)'
            )
            q-linear-progress(v-if='loadingMoreDiffs', indeterminate, color='primary', rounded)
            .process-decision-info__rid-more(v-if='hasMoreDiffs')
              BaseButton(
                variant='secondary',
                size='sm',
                :loading='loadingMoreDiffs',
                @click='loadMoreDiffs'
              )
                | {{ $t('questions.questionCard.showMoreDiffs', { count: nextDiffChunk, total: remainingDiffs }) }}
        DocumentHtmlReader.process-decision-info__rid-html(
          v-else,
          :html='ridDocument.html',
          profile='document'
        )

      BaseBanner(v-else-if='ridLoaded', variant='info')
        | {{ $t('questions.questionCard.ridEmpty') }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { SovietContract } from 'cooptypes';
import { BaseBanner, BaseButton, BaseCard } from '@coopenomics/ui-kit';
import { liveTable, useLiveReload } from 'src/shared/lib/realtime';
import type { IAgenda } from 'src/entities/Agenda/model';
import { useSystemStore } from 'src/entities/System/model';
import { env } from 'src/shared/config';
import { t } from 'src/shared/i18n';
import { sanitizeDocumentHtml } from 'src/shared/lib/utils';
import { DocumentHtmlReader } from 'src/shared/ui/DocumentHtmlReader';
import { Editor } from 'src/shared/ui/Editor';
import { appSessionToken } from 'src/widgets/IsolatedAppFrame/model/app-session';
import { ProcessContent } from 'src/widgets/Process/ProcessContentCard';

/**
 * Связка типа решения совета с типом процесса в `processContentRegistry`
 * и полем хэша в метаданных заявления.
 */
const PROCESS_BY_DECISION_TYPE: Record<string, { processType: string; hashKey: string }> = {
  createresult: { processType: 'p.cap.rid', hashKey: 'result_hash' },
  createpgprp: { processType: 'p.cap.prop', hashKey: 'property_hash' },
};

const CAPITAL_PACKAGE = '@voskhod/capital';
const DIFF_INITIAL_LIMIT = 3;
const DIFF_PAGE_STEP = 5;

/** Лёгкий поиск метаданных результата (без колонки `data`), чтобы получить `project_hash` по `result_hash`. */
const CAPITAL_RESULTS_META_QUERY = `query CapitalResultMeta($filter: CapitalResultFilter, $options: PaginationInput) {
  capitalResults(filter: $filter, options: $options) {
    totalPages
    items {
      result_hash
      project_hash
    }
  }
}`;

/** Ленивый предпросмотр РИД: основной текст и порция блоков диффов. */
const CAPITAL_RESULT_PREVIEW_QUERY = `query CapitalResultPreview($data: CapitalGetResultPreviewInput!) {
  capitalResultPreview(data: $data) {
    result_hash
    has_data
    kind
    markdown
    html
    diff_html_blocks
    total_diff_blocks
    has_more_diffs
  }
}`;

type ParsedRidDocument =
  | { format: 'v2'; markdown: string; diffHtmlBlocks: string[] }
  | { format: 'html'; html: string };

interface CapitalResultPreviewResponse {
  result_hash?: string;
  has_data?: boolean;
  kind?: string | null;
  markdown?: string | null;
  html?: string | null;
  diff_html_blocks?: string[] | null;
  total_diff_blocks?: number | null;
  has_more_diffs?: boolean | null;
}

const props = defineProps<{ agenda: IAgenda }>();
const { info } = useSystemStore();

const coopname = computed(() => props.agenda.table?.coopname || info.coopname);

const resolved = computed(() => {
  const type = props.agenda.table?.type;
  if (!type) return null;
  const spec = PROCESS_BY_DECISION_TYPE[type];
  if (!spec) return null;

  const rawMeta = props.agenda.table?.statement?.meta as unknown;
  if (!rawMeta) return null;
  try {
    const meta = (typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta) as Record<string, unknown>;
    const hash = meta[spec.hashKey];
    if (typeof hash !== 'string' || !hash.trim()) return null;
    const username =
      typeof meta.username === 'string' && meta.username.trim()
        ? meta.username.trim()
        : props.agenda.table?.username || '';
    return { type, processType: spec.processType, hash: hash.trim(), username };
  } catch {
    return null;
  }
});

const isRidDecision = computed(() => resolved.value?.type === 'createresult');

const ridDocument = ref<ParsedRidDocument | null>(null);
const ridOpen = ref(false);
const ridLoading = ref(false);
const ridLoaded = ref(false);
const ridError = ref<string | null>(null);
const ridProjectHash = ref('');
const totalDiffBlocks = ref(0);
const hasMoreDiffs = ref(false);
const loadingMoreDiffs = ref(false);
let ridRequestSeq = 0;

const loadedDiffCount = computed(() =>
  ridDocument.value?.format === 'v2' ? ridDocument.value.diffHtmlBlocks.length : 0,
);

const remainingDiffs = computed(() => Math.max(0, totalDiffBlocks.value - loadedDiffCount.value));
const nextDiffChunk = computed(() => Math.min(DIFF_PAGE_STEP, remainingDiffs.value || DIFF_PAGE_STEP));

const ridKey = computed(() =>
  resolved.value?.type === 'createresult'
    ? `${resolved.value.hash.toLowerCase()}:${resolved.value.username}`
    : '',
);

async function capitalGraphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const token = await appSessionToken(CAPITAL_PACKAGE);
  const res = await fetch(`${env.BACKEND_URL}/v1/graphql`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const json = (await res.json()) as { data?: T; errors?: Array<{ message?: string }> };
  if (json.errors?.length) {
    throw new Error(json.errors[0]?.message || t('questions.questionCard.ridLoadError'));
  }
  if (!json.data) {
    throw new Error(t('questions.questionCard.ridLoadError'));
  }
  return json.data;
}

async function resolveProjectHashByResultHash(hash: string, username: string): Promise<string | null> {
  const target = hash.toLowerCase();
  const maxPages = 10;
  for (let page = 1; page <= maxPages; page += 1) {
    const data = await capitalGraphql<{
      capitalResults?: {
        totalPages?: number;
        items?: Array<{ result_hash?: string; project_hash?: string | null }>;
      };
    }>(CAPITAL_RESULTS_META_QUERY, {
      filter: username ? { username } : {},
      options: { page, limit: 100 },
    });
    const items = data.capitalResults?.items ?? [];
    const match = items.find((item) => item.result_hash?.toLowerCase() === target);
    if (match?.project_hash) {
      return match.project_hash;
    }
    const totalPages = data.capitalResults?.totalPages ?? 1;
    if (page >= totalPages) break;
  }
  return null;
}

async function loadRidPreview(): Promise<void> {
  if (!resolved.value || resolved.value.type !== 'createresult') return;
  const { hash, username } = resolved.value;
  const seq = ++ridRequestSeq;
  ridLoading.value = true;
  ridError.value = null;

  try {
    const projectHash = ridProjectHash.value || (await resolveProjectHashByResultHash(hash, username));
    if (seq !== ridRequestSeq) return;
    if (!projectHash || !username) {
      ridDocument.value = null;
      totalDiffBlocks.value = 0;
      hasMoreDiffs.value = false;
      ridLoaded.value = true;
      return;
    }

    ridProjectHash.value = projectHash;
    const data = await capitalGraphql<{ capitalResultPreview?: CapitalResultPreviewResponse | null }>(
      CAPITAL_RESULT_PREVIEW_QUERY,
      {
        data: {
          username,
          project_hash: projectHash,
          include_body: true,
          diff_offset: 0,
          diff_limit: DIFF_INITIAL_LIMIT,
        },
      },
    );
    if (seq !== ridRequestSeq) return;

    const preview = data.capitalResultPreview;
    if (!preview || !preview.has_data) {
      ridDocument.value = null;
      totalDiffBlocks.value = 0;
      hasMoreDiffs.value = false;
      ridLoaded.value = true;
      return;
    }

    if (preview.kind === 'v2') {
      const blocks = Array.isArray(preview.diff_html_blocks) ? preview.diff_html_blocks : [];
      ridDocument.value = {
        format: 'v2',
        markdown: preview.markdown || '',
        diffHtmlBlocks: blocks,
      };
      totalDiffBlocks.value = Number(preview.total_diff_blocks ?? blocks.length);
      hasMoreDiffs.value = Boolean(preview.has_more_diffs);
    } else if (preview.html) {
      ridDocument.value = { format: 'html', html: preview.html };
      totalDiffBlocks.value = 0;
      hasMoreDiffs.value = false;
    } else {
      ridDocument.value = null;
      totalDiffBlocks.value = 0;
      hasMoreDiffs.value = false;
    }
    ridLoaded.value = true;
  } catch (err) {
    if (seq !== ridRequestSeq) return;
    ridError.value = err instanceof Error && err.message ? err.message : t('questions.questionCard.ridLoadError');
  } finally {
    if (seq === ridRequestSeq) {
      ridLoading.value = false;
    }
  }
}

async function loadMoreDiffs(): Promise<void> {
  if (loadingMoreDiffs.value || !hasMoreDiffs.value || !resolved.value || !ridProjectHash.value) return;
  if (ridDocument.value?.format !== 'v2') return;

  const { username } = resolved.value;
  const seq = ridRequestSeq;
  const offset = ridDocument.value.diffHtmlBlocks.length;
  loadingMoreDiffs.value = true;

  try {
    const data = await capitalGraphql<{ capitalResultPreview?: CapitalResultPreviewResponse | null }>(
      CAPITAL_RESULT_PREVIEW_QUERY,
      {
        data: {
          username,
          project_hash: ridProjectHash.value,
          include_body: false,
          diff_offset: offset,
          diff_limit: DIFF_PAGE_STEP,
        },
      },
    );
    if (seq !== ridRequestSeq || ridDocument.value?.format !== 'v2') return;

    const preview = data.capitalResultPreview;
    const chunk = Array.isArray(preview?.diff_html_blocks) ? preview.diff_html_blocks : [];
    if (chunk.length > 0) {
      ridDocument.value = {
        ...ridDocument.value,
        diffHtmlBlocks: [...ridDocument.value.diffHtmlBlocks, ...chunk],
      };
    }
    totalDiffBlocks.value = Number(preview?.total_diff_blocks ?? ridDocument.value.diffHtmlBlocks.length);
    hasMoreDiffs.value = Boolean(preview?.has_more_diffs) && chunk.length > 0;
  } catch (err) {
    if (seq !== ridRequestSeq) return;
    ridError.value = err instanceof Error && err.message ? err.message : t('questions.questionCard.ridLoadError');
  } finally {
    if (seq === ridRequestSeq) {
      loadingMoreDiffs.value = false;
    }
  }
}

function toggleRid(): void {
  ridOpen.value = !ridOpen.value;
  if (ridOpen.value && !ridLoaded.value && !ridLoading.value) {
    void loadRidPreview();
  }
}

function reloadRidPreview(): void {
  ridLoaded.value = false;
  void loadRidPreview();
}

watch(
  ridKey,
  (nextKey, prevKey) => {
    if (nextKey === prevKey) return;
    ridRequestSeq += 1;
    ridDocument.value = null;
    ridOpen.value = false;
    ridLoading.value = false;
    ridLoaded.value = false;
    ridError.value = null;
    ridProjectHash.value = '';
    totalDiffBlocks.value = 0;
    hasMoreDiffs.value = false;
    loadingMoreDiffs.value = false;
  },
  { immediate: true },
);

useLiveReload([liveTable(SovietContract, SovietContract.Tables.Decisions)], () => {
  if (ridOpen.value && !ridLoaded.value && !ridLoading.value) {
    void loadRidPreview();
  }
});
</script>

<style scoped>
.process-decision-info {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.process-decision-info__rid {
  padding: 0;
  overflow: hidden;
}

.process-decision-info__rid-toggle {
  display: flex;
  align-items: center;
  gap: var(--p-3);
  width: 100%;
  padding: var(--p-3) var(--p-4);
  border: 0;
  background: transparent;
  cursor: pointer;
  text-align: left;
  color: var(--p-ink);
  transition: background-color 0.15s ease;
}

.process-decision-info__rid-toggle:hover {
  background: var(--p-surface-subtle);
}

.process-decision-info__rid-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: var(--p-r-md);
  background: var(--p-accent-soft);
  color: var(--p-accent);
  flex: none;
}

.process-decision-info__rid-title {
  flex: 1;
  min-width: 0;
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  line-height: 1.35;
}

.process-decision-info__rid-chevron {
  color: var(--p-ink-3);
  flex: none;
}

.process-decision-info__rid-body {
  padding: var(--p-4);
  border-top: 1px solid var(--p-border);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.process-decision-info__rid-loading,
.process-decision-info__rid-error {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.process-decision-info__rid-diffs {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.process-decision-info__rid-diff {
  padding: var(--p-3);
  border-radius: var(--p-r-md);
  border: 1px solid var(--p-border);
  background: var(--p-surface-subtle);
  font-size: var(--p-fs-body-sm);
  overflow-x: auto;
}

.process-decision-info__rid-more {
  display: flex;
  justify-content: flex-start;
}

.process-decision-info__rid-html {
  font-size: var(--p-fs-body-sm);
  line-height: 1.55;
  color: var(--p-ink);
  overflow-wrap: anywhere;
}
</style>
