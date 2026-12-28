import { describe, expect, it, vi } from 'vitest';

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

const {
  describeApprovalContext,
  getApprovalDocumentMeta,
  getApprovalDrawerTitle,
  getApprovalLookupPlan,
  needsApprovalEnrichment,
} = await import('src/shared/lib/approval');
type ApprovalLike = import('src/shared/lib/approval').ApprovalLike;

function approval(
  meta: Record<string, unknown>,
  action = 'apprvappndx',
  contract = 'capital',
): ApprovalLike {
  return {
    approval_hash: 'hash-1',
    username: 'ivanov',
    callback_contract: contract,
    callback_action_approve: action,
    document: { rawDocument: { meta } },
  };
}

describe('контекст запроса одобрения из документа', () => {
  it('happy: допуск к проекту показывает проект и компонент в строке и фактах', () => {
    const context = describeApprovalContext(
      approval({
        project_name: 'Проект заголовок',
        component_name: 'Компонент Е2Е v1.1',
      }),
    );
    expect(context.summary).toBe(
      'approvalContext.projectSummary|{"name":"Проект заголовок"} · approvalContext.componentSummary|{"name":"Компонент Е2Е v1.1"}',
    );
    expect(context.facts.map((fact) => [fact.key, fact.value])).toEqual([
      ['project', 'Проект заголовок'],
      ['component', 'Компонент Е2Е v1.1'],
    ]);
  });

  it('side: без названий проекта и компонента план догрузки идёт по хешам', () => {
    const plan = getApprovalLookupPlan(
      approval({
        project_hash: 'ABC',
        component_hash: 'DEF',
        result_hash: '123',
      }),
    );
    expect(needsApprovalEnrichment(plan)).toBe(true);
    expect(plan).toMatchObject({
      projectHash: 'abc',
      componentHash: 'def',
      resultHash: '123',
      username: 'ivanov',
    });
  });

  it('side: с готовыми названиями проекта и компонента догрузка не нужна', () => {
    const plan = getApprovalLookupPlan(
      approval({ project_name: 'Проект', component_name: 'Компонент' }),
    );
    expect(needsApprovalEnrichment(plan)).toBe(false);
  });

  it('side: нет только названия проекта — project_hash всё равно попадает в план', () => {
    const plan = getApprovalLookupPlan(
      approval({ component_name: 'Компонент', project_hash: 'ABC' }),
    );
    expect(plan?.projectHash).toBe('abc');
    expect(plan?.resultHash).toBeUndefined();
  });

  it('side: хеш результата у акта даёт план догрузки проекта', () => {
    const plan = getApprovalLookupPlan(
      approval({ result_hash: 'ABCD', total_amount: '100.0000 RUB' }, 'signact2'),
    );
    expect(plan?.resultHash).toBe('abcd');
    expect(needsApprovalEnrichment(plan)).toBe(true);
  });

  it('side: мета приходит JSON-строкой и разбирается', () => {
    const item: ApprovalLike = {
      document: { document: { meta: JSON.stringify({ project_name: 'Проект из строки' }) } },
    };
    expect(getApprovalDocumentMeta(item)).toEqual({ project_name: 'Проект из строки' });
  });

  it('side: без проекта и названий сумма остаётся фактом, а не названием', () => {
    const item = approval(
      { total_amount: '79612.3279 RUB', percent_of_result: '84.47' },
      'signact2',
    );
    const context = describeApprovalContext(item);
    expect(context.facts.map((fact) => fact.key)).toEqual(['total-amount', 'percent']);
    expect(context.summary).toContain('approvalContext.amountSummary');
    expect(getApprovalDrawerTitle(item, 'Акт приёма-передачи РИД', 'Запрос одобрения')).toBe(
      'Акт приёма-передачи РИД',
    );
    expect(getApprovalDrawerTitle(null, 'Акт приёма-передачи РИД', 'Запрос одобрения')).toBe(
      'Запрос одобрения',
    );
  });
});
