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
const RESULT_PAGE_LIMIT = 100;
const RESULT_MAX_PAGES = 10;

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
    totalPages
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

/** null — запрос не удался (попробуем позже), {} — данных нет. */
async function fetchCapitalProject(hash: string): Promise<ApprovalContextExtras | null> {
  const data = await graphqlForApp<{
    capitalProject?: { title?: string | null; parent_title?: string | null } | null;
  }>(CAPITAL_PACKAGE, CAPITAL_PROJECT_QUERY, { data: { hash } });
  if (!data) return null;
  const project = data.capitalProject;
  if (!project?.title) return {};
  if (project.parent_title) {
    return { projectName: project.parent_title, componentName: project.title };
  }
  return { projectName: project.title };
}

/** null — запрос не удался (попробуем позже), {} — результата или проекта нет. */
async function fetchResultProject(
  resultHash: string,
  username: string,
  getProject: (hash: string) => Promise<ApprovalContextExtras | null>,
): Promise<ApprovalContextExtras | null> {
  if (!username) return {};
  for (let page = 1; page <= RESULT_MAX_PAGES; page += 1) {
    const data = await graphqlForApp<{
      capitalResults?: {
        totalPages?: number | null;
        items?: Array<{ result_hash?: string | null; project_hash?: string | null }>;
      };
    }>(CAPITAL_PACKAGE, CAPITAL_RESULTS_QUERY, {
      filter: { username },
      options: { page, limit: RESULT_PAGE_LIMIT },
    });
    if (!data) return null;
    const result = data.capitalResults;
    const hit = result?.items?.find(
      (item) => (item.result_hash || '').toLowerCase() === resultHash,
    );
    if (hit?.project_hash) {
      return getProject(hit.project_hash.toLowerCase());
    }
    const totalPages = Number(result?.totalPages ?? 1);
    if (!Number.isFinite(totalPages) || page >= totalPages) break;
  }
  return {};
}

async function fetchEdubridgeBrief(ridHash: string): Promise<ApprovalContextExtras | null> {
  const data = await graphqlForApp<{
    edubridgeContributionBrief?: {
      course_title?: string | null;
      teacher_name?: string | null;
      teacher_username?: string | null;
      rid_type?: string | null;
    } | null;
  }>(EDUBRIDGE_PACKAGE, EDUBRIDGE_BRIEF_QUERY, { ridHash });
  if (!data) return null;
  const brief = data.edubridgeContributionBrief;
  if (!brief) return {};
  return {
    courseTitle: brief.course_title || null,
    teacherName: brief.teacher_name || brief.teacher_username || null,
    ridType: brief.rid_type || null,
  };
}

/**
 * Контекст одобрений для строк реестра и правой панели. Сначала читаем
 * метаданные подписанного документа; чего в них нет (название проекта по
 * хешу, курс по хешу РИД) — догружаем через приложение-владелец. Одинаковые
 * хеши запрашиваются один раз, неудачная попытка повторяется при следующем
 * обновлении списка или открытии панели.
 */
export function useApprovalContext(getApprovals: () => ApprovalLike[]) {
  const extrasByKey = ref<Record<string, ApprovalContextExtras>>({});
  const resolvedKeys = new Set<string>();
  const pendingByKey = new Map<string, Promise<void>>();
  const hashCache = new Map<string, ApprovalContextExtras>();
  const hashInFlight = new Map<string, Promise<ApprovalContextExtras | null>>();

  function cachedByHash(
    key: string,
    load: () => Promise<ApprovalContextExtras | null>,
  ): Promise<ApprovalContextExtras | null> {
    if (hashCache.has(key)) return Promise.resolve(hashCache.get(key) ?? {});
    const running = hashInFlight.get(key);
    if (running) return running;
    const promise = load()
      .then((value) => {
        if (value !== null) hashCache.set(key, value);
        return value;
      })
      .catch(() => null)
      .finally(() => {
        hashInFlight.delete(key);
      });
    hashInFlight.set(key, promise);
    return promise;
  }

  function getCapitalProject(hash: string): Promise<ApprovalContextExtras | null> {
    return cachedByHash(`project:${hash}`, () => fetchCapitalProject(hash));
  }

  async function loadLookupExtras(plan: ApprovalLookupPlan): Promise<{
    extras: ApprovalContextExtras;
    failed: boolean;
  }> {
    let extras: ApprovalContextExtras = {};
    let failed = false;
    const apply = async (
      key: string,
      load: () => Promise<ApprovalContextExtras | null>,
    ): Promise<void> => {
      const value = await cachedByHash(key, load);
      if (value === null) {
        failed = true;
        return;
      }
      extras = { ...extras, ...value };
    };

    if (plan.projectHash) {
      await apply(`project:${plan.projectHash}`, () => fetchCapitalProject(plan.projectHash as string));
    }
    if (plan.componentHash) {
      await apply(`project:${plan.componentHash}`, () => fetchCapitalProject(plan.componentHash as string));
    }
    // Результат ищем только пока проект неизвестен: его ответ даёт лишь проект.
    if (plan.resultHash && !extras.projectName) {
      await apply(`result:${plan.username || ''}:${plan.resultHash}`, () =>
        fetchResultProject(plan.resultHash as string, plan.username || '', getCapitalProject),
      );
    }
    if (plan.ridHash) {
      await apply(`rid:${plan.ridHash}`, () => fetchEdubridgeBrief(plan.ridHash as string));
    }
    return { extras, failed };
  }

  function contextKey(approval: ApprovalLike): string | null {
    return approval.approval_hash || null;
  }

  function ensureApprovalContext(approval: ApprovalLike): Promise<void> {
    const key = contextKey(approval);
    if (!key || resolvedKeys.has(key)) return Promise.resolve();
    const running = pendingByKey.get(key);
    if (running) return running;
    const plan = getApprovalLookupPlan(approval);
    if (!needsApprovalEnrichment(plan) || !plan) return Promise.resolve();

    const task = (async () => {
      const { extras, failed } = await loadLookupExtras(plan);
      if (Object.keys(extras).length) {
        extrasByKey.value = {
          ...extrasByKey.value,
          [key]: { ...(extrasByKey.value[key] || {}), ...extras },
        };
      }
      if (!failed) resolvedKeys.add(key);
    })()
      .catch(() => {
        // Ошибку догрузки не кэшируем: следующий заход попробует снова.
      })
      .finally(() => pendingByKey.delete(key));
    pendingByKey.set(key, task);
    return task;
  }

  watch(
    getApprovals,
    (list) => {
      for (const approval of list ?? []) void ensureApprovalContext(approval);
    },
    { immediate: true },
  );

  function contextOf(approval: ApprovalLike): ApprovalContextView {
    const key = contextKey(approval);
    return describeApprovalContext(approval, key ? extrasByKey.value[key] : undefined);
  }

  return { contextOf, ensureApprovalContext };
}
