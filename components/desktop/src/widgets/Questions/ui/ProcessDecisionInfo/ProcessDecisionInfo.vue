<template lang="pug">
//- Содержание вопроса совета от приложения процесса через общий реестр
//- `processContentRegistry`: ядро запрашивает сведения по хэшу процесса
//- из метаданных заявления и рендерит единую карточку фактов. Для РИД
//- ниже показывается раскрываемая карточка с самим текстом результата.
.process-decision-info(v-if='resolved')
  ProcessContent(
    :coopname='coopname',
    :process-hash='resolved.hash',
    :process-type='resolved.processType'
  )

  BaseCard.process-decision-info__rid(v-if='ridDocument', variant='flat')
    button.process-decision-info__rid-toggle(
      type='button',
      :aria-expanded='ridOpen',
      @click='ridOpen = !ridOpen'
    )
      .process-decision-info__rid-icon
        q-icon(name='description', size='18px')
      .process-decision-info__rid-title {{ $t('questions.questionCard.ridTitle') }}
      q-icon.process-decision-info__rid-chevron(
        :name='ridOpen ? "expand_less" : "expand_more"',
        size='20px'
      )

    .process-decision-info__rid-body(v-if='ridOpen')
      template(v-if='ridDocument.format === "v2"')
        .process-decision-info__rid-md(v-if='ridDocument.markdown')
          Editor(
            :model-value='ridDocument.markdown',
            :readonly='true',
            :min-height='0',
            :padded='false'
          )
        .process-decision-info__rid-diffs(v-if='ridDocument.diffHtmlBlocks.length')
          .process-decision-info__rid-diff(
            v-for='(block, idx) in visibleDiffs',
            :key='idx',
            v-html='sanitizeDocumentHtml(block)'
          )
          .process-decision-info__rid-more(v-if='hasMoreDiffs')
            BaseButton(variant='secondary', size='sm', @click='diffLimit += 5')
              | {{ $t('questions.questionCard.showMoreDiffs', { count: Math.min(5, ridDocument.diffHtmlBlocks.length - diffLimit), total: ridDocument.diffHtmlBlocks.length - diffLimit }) }}
      .process-decision-info__rid-html(
        v-else,
        v-html='sanitizeDocumentHtml(ridDocument.html)'
      )
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { SovietContract } from 'cooptypes';
import { BaseButton, BaseCard } from '@coopenomics/ui-kit';
import { liveTable, useLiveReload } from 'src/shared/lib/realtime';
import type { IAgenda } from 'src/entities/Agenda/model';
import { useSystemStore } from 'src/entities/System/model';
import { env } from 'src/shared/config';
import { sanitizeDocumentHtml } from 'src/shared/lib/utils';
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
const CAPITAL_RESULTS_QUERY = `query CapitalResultText($filter: CapitalResultFilter, $options: PaginationInput) {
  capitalResults(filter: $filter, options: $options) {
    items {
      result_hash
      data
    }
  }
}`;

type ParsedRidDocument =
  | { format: 'v2'; markdown: string; diffHtmlBlocks: string[] }
  | { format: 'html'; html: string };

function parseRidData(raw: string): ParsedRidDocument | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as { v?: number; markdown?: unknown; diffHtmlBlocks?: unknown };
      if (obj && obj.v === 2) {
        const markdown = typeof obj.markdown === 'string' ? obj.markdown : '';
        const diffHtmlBlocks = Array.isArray(obj.diffHtmlBlocks)
          ? obj.diffHtmlBlocks.filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
          : [];
        if (markdown.trim() || diffHtmlBlocks.length) {
          return { format: 'v2', markdown, diffHtmlBlocks };
        }
        return null;
      }
    } catch {
      // Fallback to raw HTML below.
    }
  }
  return { format: 'html', html: trimmed };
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

const ridDocument = ref<ParsedRidDocument | null>(null);
const ridOpen = ref(false);
const diffLimit = ref(3);

const visibleDiffs = computed(() =>
  ridDocument.value?.format === 'v2' ? ridDocument.value.diffHtmlBlocks.slice(0, diffLimit.value) : [],
);

const hasMoreDiffs = computed(
  () => ridDocument.value?.format === 'v2' && ridDocument.value.diffHtmlBlocks.length > diffLimit.value,
);

const ridKey = computed(() =>
  resolved.value?.type === 'createresult'
    ? `${resolved.value.hash.toLowerCase()}:${resolved.value.username}`
    : '',
);

async function loadRidDocument(hash: string, username: string): Promise<void> {
  try {
    const token = await appSessionToken(CAPITAL_PACKAGE);
    const res = await fetch(`${env.BACKEND_URL}/v1/graphql`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        query: CAPITAL_RESULTS_QUERY,
        variables: {
          filter: username ? { username } : {},
          options: { page: 1, limit: 100 },
        },
      }),
    });
    if (!res.ok) return;
    const json = (await res.json()) as {
      data?: { capitalResults?: { items?: Array<{ result_hash?: string; data?: string | null }> } };
    };
    const target = hash.toLowerCase();
    const match = json.data?.capitalResults?.items?.find(
      (item) => item.result_hash?.toLowerCase() === target,
    );
    if (match?.data && resolved.value?.hash.toLowerCase() === target) {
      ridDocument.value = parseRidData(match.data);
    }
  } catch {
    // Оставляем уже загруженный текст результата, чтобы опрос не сбрасывал блок.
  }
}

watch(
  ridKey,
  (nextKey, prevKey) => {
    if (nextKey === prevKey) return;
    ridDocument.value = null;
    ridOpen.value = false;
    diffLimit.value = 3;
    if (nextKey && resolved.value) {
      void loadRidDocument(resolved.value.hash, resolved.value.username);
    }
  },
  { immediate: true },
);

useLiveReload([liveTable(SovietContract, SovietContract.Tables.Decisions)], () => {
  if (ridKey.value && resolved.value) {
    void loadRidDocument(resolved.value.hash, resolved.value.username);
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
