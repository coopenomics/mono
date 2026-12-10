<template lang="pug">
//- Сведения о взносе преподавателя для вопроса совета: что передаётся
//- кооперативу, по какому курсу, группе и занятию, на какую сумму. Совет
//- читает их рядом с заявлением, прежде чем голосовать.
.edu-rid-info
  CardListSkeleton(v-if="firstLoad" :count="1")

  BaseBanner(v-else-if="!brief" variant="info")
    template(#icon)
      q-icon(name="info")
    | {{ $t('processDecisions.edubridgeRid.missing') }}

  template(v-else)
    DataRow(:label="$t('processDecisions.edubridgeRid.course')" :value="brief.course_title || '______'")
    DataRow(v-if="brief.group_title" :label="$t('processDecisions.edubridgeRid.group')" :value="brief.group_title")
    DataRow(v-if="lessonLine" :label="$t('processDecisions.edubridgeRid.lesson')" :value="lessonLine" :hint="brief.lesson_topic ? $t('processDecisions.edubridgeRid.lessonTopic', { topic: brief.lesson_topic }) : undefined")
    DataRow(:label="$t('processDecisions.edubridgeRid.teacher')" :value="brief.teacher_name || brief.teacher_username")
    DataRow(:label="$t('processDecisions.edubridgeRid.kind')" :value="ridType")
    DataRow(v-if="brief.learners_count" :label="$t('processDecisions.edubridgeRid.learners')" :value="String(brief.learners_count)")
    DataRow(v-if="brief.hourly_rate" :label="$t('processDecisions.edubridgeRid.hourlyRate')" :value="formatAsset2Digits(brief.hourly_rate)")
    DataRow(:label="$t('processDecisions.edubridgeRid.amount')" :value="formatAsset2Digits(brief.amount)" :hint="$t('processDecisions.edubridgeRid.amountHint')")
    DataRow(v-if="brief.hold_until" :label="$t('processDecisions.edubridgeRid.holdUntil')" :value="formatDate(brief.hold_until)" :hint="$t('processDecisions.edubridgeRid.holdHint')")

    //- Что именно передаётся кооперативу: ссылки на запись, конспект, задания.
    DataRow(:label="$t('processDecisions.edubridgeRid.materials')")
      template(#value-override)
        .edu-rid-info__files(v-if="brief.links.length")
          template(v-for="link in brief.links" :key="link")
            a.edu-rid-info__link(v-if="isUrl(link)" :href="link" target="_blank" rel="noopener")
              q-icon(name="link" size="14px")
              span {{ link }}
            span(v-else) {{ link }}
        span(v-else) ______
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { IAgenda } from 'src/entities/Agenda/model';
import { env } from 'src/shared/config';
import { useFirstLoad } from 'src/shared/lib/composables';
import { useLiveReload } from 'src/shared/lib/realtime';
import { formatAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { BaseBanner, CardListSkeleton, DataRow } from '@coopenomics/ui-kit';
import { appSessionToken } from 'src/widgets/IsolatedAppFrame/model/app-session';
import { t } from 'src/shared/i18n';

interface ContributionBrief {
  rid_hash: string;
  teacher_username: string;
  teacher_name?: string | null;
  course_title?: string | null;
  group_title?: string | null;
  lesson_number?: number | null;
  held_at?: string | null;
  duration_minutes?: number | null;
  lesson_topic?: string | null;
  rid_type: string;
  amount: string;
  hourly_rate?: string | null;
  learners_count?: number | null;
  hold_until?: string | null;
  links: string[];
}

const EDUBRIDGE_PACKAGE = '@voskhod/edubridge';
const BRIEF_QUERY = `query EdubridgeContributionBrief($ridHash: String!) {
  edubridgeContributionBrief(ridHash: $ridHash) {
    rid_hash teacher_username teacher_name course_title group_title
    lesson_number held_at duration_minutes lesson_topic rid_type
    amount hourly_rate learners_count hold_until links
  }
}`;

const RID_TYPE_KEYS: Record<string, string> = {
  LESSON_RECORDING: 'processDecisions.edubridgeRid.type.LESSON_RECORDING',
  METHODICAL_MATERIAL: 'processDecisions.edubridgeRid.type.METHODICAL_MATERIAL',
  COURSE_PROGRAM: 'processDecisions.edubridgeRid.type.COURSE_PROGRAM',
  ASSESSMENT_MATERIAL: 'processDecisions.edubridgeRid.type.ASSESSMENT_MATERIAL',
  OTHER: 'processDecisions.edubridgeRid.type.OTHER',
};

const props = defineProps<{ agenda: IAgenda }>();

const brief = ref<ContributionBrief | null>(null);
const loading = ref(true);
const firstLoad = useFirstLoad(loading);

const ridHash = computed(() => {
  const meta = props.agenda.table?.statement?.meta as unknown;
  if (!meta) return '';
  try {
    const parsed = (typeof meta === 'string' ? JSON.parse(meta) : meta) as { rid_hash?: string };
    return String(parsed.rid_hash ?? '');
  } catch {
    return '';
  }
});

async function fetchBrief(hash: string): Promise<ContributionBrief | null> {
  const token = await appSessionToken(EDUBRIDGE_PACKAGE);
  const res = await fetch(`${env.BACKEND_URL}/v1/graphql`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query: BRIEF_QUERY, variables: { ridHash: hash } }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { data?: { edubridgeContributionBrief?: ContributionBrief | null } };
  return json.data?.edubridgeContributionBrief ?? null;
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    brief.value = ridHash.value ? await fetchBrief(ridHash.value) : null;
  } catch {
    brief.value = null;
  } finally {
    loading.value = false;
  }
}

const ridType = computed(() => {
  if (!brief.value) return '';
  const key = RID_TYPE_KEYS[brief.value.rid_type];
  return key ? t(key as never) : String(brief.value.rid_type);
});

const formatDate = (v: unknown) => (v ? new Date(String(v)).toLocaleDateString('ru-RU') : '______');
const isUrl = (v: string) => /^https?:\/\//i.test(v);

function formatLessonMoment(iso: string | null | undefined): string {
  if (!iso) return '______';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '______';
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const lessonLine = computed(() => {
  const b = brief.value;
  if (!b || b.lesson_number == null) return '';
  return t('processDecisions.edubridgeRid.lessonLine', {
    number: b.lesson_number,
    moment: formatLessonMoment(b.held_at),
    minutes: b.duration_minutes ?? 0,
  });
});

watch(ridHash, () => void load(), { immediate: true });
useLiveReload(
  [
    { code: EDUBRIDGE_PACKAGE, table: 'edubridge_contributions' },
    { code: EDUBRIDGE_PACKAGE, table: 'edubridge_lessons' },
  ],
  load,
);
</script>

<style scoped>
.edu-rid-info__files {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
  min-width: 0;
}
.edu-rid-info__link {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
  color: var(--p-primary);
  overflow-wrap: anywhere;
}
</style>
