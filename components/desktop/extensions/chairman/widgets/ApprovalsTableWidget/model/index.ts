import { ref, watch } from 'vue';
import { env } from 'src/shared/config';
import { appSessionToken } from 'src/widgets/IsolatedAppFrame/model/app-session';
import {
  describeApprovalContext,
  getApprovalLookupPlan,
  needsApprovalEnrichment,
  type ApprovalContextExtras,
  type ApprovalContextView,
  type ApprovalLike,
  type ApprovalLookupPlan,
} from 'src/shared/lib/approval';

const CAPITAL_PACKAGE = '@voskhod/capital';
const EDUBRIDGE_PACKAGE = '@voskhod/edubridge';

const CAPITAL_PROJECT_QUERY = `query ApprovalCapitalProject($data: CapitalGetProjectInput!) {
  capitalProject(data: $data) {
    title
    project_hash
    parent_hash
    parent_title
  }
}`;

const CAPITAL_RESULTS_QUERY = `query ApprovalCapitalResults($filter: CapitalResultFilter, $options: PaginationInput) {
  capitalResults(filter: $filter, options: $options) {
    items {
      result_hash
      project_hash
    }
  }
}`;

const EDUBRIDGE_BRIEF_QUERY = `query ApprovalEdubridgeBrief($ridHash: String!) {
  edubridgeContributionBrief(ridHash: $ridHash) {
    course_title
    teacher_name
    teacher_username
    rid_type
  }
}`;

async function graphqlForApp<T>(
  packageId: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<T | null> {
  try {
    const token = await appSessionToken(packageId);
    const res = await fetch(`${env.BACKEND_URL}/v1/graphql`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: T; errors?: unknown[] };
    if (json.errors?.length || !json.data) return null;
    return json.data;
  } catch {
    // Догрузка — дополнение к документу: её отказ не мешает показать запрос.
    return null;
  }
}

async function loadCapitalProject(hash: string): Promise<ApprovalContextExtras> {
  const data = await graphqlForApp<{
    capitalProject?: { title?: string | null; parent_title?: string | null } | null;
  }>(CAPITAL_PACKAGE, CAPITAL_PROJECT_QUERY, { data: { hash } });
  const project = data?.capitalProject;
  if (!project?.title) return {};
  if (project.parent_title) {
    return { projectName: project.parent_title, componentName: project.title };
  }
  return { projectName: project.title };
}

async function loadResultProject(resultHash: string, username: string): Promise<ApprovalContextExtras> {
  if (!username) return {};
  const data = await graphqlForApp<{
    capitalResults?: {
      items?: Array<{ result_hash?: string | null; project_hash?: string | null }>;
    };
  }>(CAPITAL_PACKAGE, CAPITAL_RESULTS_QUERY, {
    filter: { username },
    options: { page: 1, limit: 100 },
  });
  const hit = data?.capitalResults?.items?.find(
    (item) => (item.result_hash || '').toLowerCase() === resultHash,
  );
  if (!hit?.project_hash) return {};
  return loadCapitalProject(hit.project_hash.toLowerCase());
}

async function loadEdubridgeBrief(ridHash: string): Promise<ApprovalContextExtras> {
  const data = await graphqlForApp<{
    edubridgeContributionBrief?: {
      course_title?: string | null;
      teacher_name?: string | null;
      teacher_username?: string | null;
      rid_type?: string | null;
    } | null;
  }>(EDUBRIDGE_PACKAGE, EDUBRIDGE_BRIEF_QUERY, { ridHash });
  const brief = data?.edubridgeContributionBrief;
  if (!brief) return {};
  return {
    courseTitle: brief.course_title || null,
    teacherName: brief.teacher_name || brief.teacher_username || null,
    ridType: brief.rid_type || null,
  };
}

async function loadLookupExtras(plan: ApprovalLookupPlan): Promise<ApprovalContextExtras> {
  let extra: ApprovalContextExtras = {};
  if (plan.projectHash) extra = { ...extra, ...(await loadCapitalProject(plan.projectHash)) };
  if (plan.componentHash) extra = { ...extra, ...(await loadCapitalProject(plan.componentHash)) };
  if (plan.resultHash && !extra.projectName) {
    extra = { ...extra, ...(await loadResultProject(plan.resultHash, plan.username || '')) };
  }
  if (plan.ridHash) extra = { ...extra, ...(await loadEdubridgeBrief(plan.ridHash)) };
  return extra;
}

/**
 * Контекст одобрений для строк реестра и правой панели. Сначала читаем
 * метаданные подписанного документа; чего в них нет (название проекта по
 * хешу, курс по хешу РИД) — догружаем через приложение-владелец и кэшируем.
 */
export function useApprovalContext(getApprovals: () => ApprovalLike[]) {
  const extrasByKey = ref<Record<string, ApprovalContextExtras>>({});
  const attempted = new Set<string>();

  function contextKey(approval: ApprovalLike): string | null {
    return approval.approval_hash || null;
  }

  async function ensureContext(approval: ApprovalLike): Promise<void> {
    const key = contextKey(approval);
    if (!key || attempted.has(key)) return;
    const plan = getApprovalLookupPlan(approval);
    if (!needsApprovalEnrichment(plan) || !plan) return;
    attempted.add(key);
    const extra = await loadLookupExtras(plan);
    if (Object.keys(extra).length) {
      extrasByKey.value = { ...extrasByKey.value, [key]: extra };
    }
  }

  watch(
    getApprovals,
    (list) => {
      for (const approval of list ?? []) void ensureContext(approval);
    },
    { immediate: true },
  );

  function contextOf(approval: ApprovalLike): ApprovalContextView {
    const key = contextKey(approval);
    return describeApprovalContext(approval, key ? extrasByKey.value[key] : undefined);
  }

  return { contextOf };
}
