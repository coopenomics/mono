import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('src/shared/i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => {
    if (key === 'approvalContext.listSeparator') return ' · ';
    return params ? `${key}|${JSON.stringify(params)}` : key;
  },
  uiLocale: () => 'ru-RU',
}));
vi.mock('src/shared/lib/utils/formatAsset2Digits', () => ({
  formatAsset2Digits: (value: string | null | undefined) => value ?? '',
}));
vi.mock('src/shared/lib/utils/dates', () => ({
  formatDocumentDate: (value?: string | null) => value ?? '',
}));
vi.mock('src/shared/config', () => ({
  env: { BACKEND_URL: 'http://backend.test' },
}));
vi.mock('src/widgets/IsolatedAppFrame/model/app-session', () => ({
  appSessionToken: async () => 'token',
}));

const { useApprovalContext } = await import(
  '../../extensions/chairman/widgets/ApprovalsTableWidget/model'
);
type ApprovalLike = import('src/shared/lib/approval').ApprovalLike;

function approval(hash: string, meta: Record<string, unknown>): ApprovalLike {
  return {
    approval_hash: hash,
    username: 'ivanov',
    callback_contract: 'capital',
    callback_action_approve: 'signact2',
    document: { rawDocument: { meta } },
  };
}

function ok(data: unknown): Response {
  return { ok: true, json: async () => ({ data }) } as unknown as Response;
}

function failure(): Response {
  return { ok: false } as unknown as Response;
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('догрузка контекста одобрений', () => {
  it('side: сетевой отказ не запоминается — следующий заход повторяет запрос', async () => {
    const item = approval('h-retry', { project_hash: 'ABC' });
    const { contextOf, ensureApprovalContext } = useApprovalContext(() => []);

    fetchMock.mockResolvedValueOnce(failure());
    await ensureApprovalContext(item);
    expect(contextOf(item).facts).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(
      ok({ capitalProject: { title: 'Проект после повтора' } }),
    );
    await ensureApprovalContext(item);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(contextOf(item).facts.find((fact) => fact.key === 'project')?.value).toBe(
      'Проект после повтора',
    );
  });

  it('side: одинаковый хеш проекта запрашивается один раз на несколько запросов', async () => {
    const first = approval('h-dedupe-1', { project_hash: 'SAME' });
    const second = approval('h-dedupe-2', { project_hash: 'SAME' });
    const { contextOf, ensureApprovalContext } = useApprovalContext(() => []);

    fetchMock.mockResolvedValue(ok({ capitalProject: { title: 'Общий проект' } }));
    await Promise.all([
      ensureApprovalContext(first),
      ensureApprovalContext(second),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(contextOf(first).facts.find((fact) => fact.key === 'project')?.value).toBe(
      'Общий проект',
    );
    expect(contextOf(second).facts.find((fact) => fact.key === 'project')?.value).toBe(
      'Общий проект',
    );
  });

  it('side: при известном проекте result_hash не запускает поиск результата', async () => {
    const item = approval('h-project-known', {
      project_hash: 'PROJECT',
      result_hash: 'RESULT',
    });
    const { contextOf, ensureApprovalContext } = useApprovalContext(() => []);

    fetchMock.mockResolvedValue(ok({ capitalProject: { title: 'Проект' } }));
    await ensureApprovalContext(item);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { query: string };
    expect(body.query).toContain('capitalProject');
    expect(body.query).not.toContain('capitalResults');
    expect(contextOf(item).facts.find((fact) => fact.key === 'project')?.value).toBe('Проект');
  });
});
