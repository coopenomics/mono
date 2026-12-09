import { describe, expect, it } from 'vitest';
import { defineComponent } from 'vue';
import type { RouteRecordNormalized } from 'vue-router';
import { keptPageNames } from 'src/shared/ui/layout/KeptRouterView/keptPages';
import { createHeaderActionsScope, useHeaderActionsReader } from 'src/shared/hooks/useHeaderActions';

/** Запись маршрута с нужными тесту полями. */
function record(meta: Record<string, unknown>, component?: object): RouteRecordNormalized {
  return { meta, components: component ? { default: component } : undefined } as unknown as RouteRecordNormalized;
}

describe('keptPageNames', () => {
  it('platform.kept.happy.1 — только отмеченные страницы, имя один раз', () => {
    const List = defineComponent({ name: 'ListOfAgendaQuestions' });
    const Detail = defineComponent({ name: 'AgendaQuestionPage' });
    const Inferred = { __name: 'ProcessesPage' };
    const names = keptPageNames([
      record({ keepAlive: true }, List),
      record({}, Detail),
      record({ keepAlive: true }, Inferred),
      record({ keepAlive: true }, List),
    ]);
    expect(names).toEqual(['ListOfAgendaQuestions', 'ProcessesPage']);
  });

  it('platform.kept.side.1 — раздел без компонента и компонент без имени пропускаются', () => {
    const names = keptPageNames([record({ keepAlive: true }), record({ keepAlive: true }, {})]);
    expect(names).toEqual([]);
  });
});

describe('кнопки шапки сохранённой страницы', () => {
  it('platform.kept.break.1 — снимаются за кадром и возвращаются при возврате', () => {
    const { headerActions } = useHeaderActionsReader();
    const Button = defineComponent({ name: 'HeaderButton', render: () => null });
    const kept = createHeaderActionsScope();
    const other = createHeaderActionsScope();
    kept.registerAction({ id: 'kept-create', component: Button, order: 1 });
    other.registerAction({ id: 'other-scan', component: Button, order: 2 });

    kept.suspend();
    expect(headerActions.value.map((a) => a.id)).toEqual(['other-scan']);

    kept.resume();
    expect(headerActions.value.map((a) => a.id)).toEqual(['kept-create', 'other-scan']);

    kept.disposeOwn();
    other.disposeOwn();
    expect(headerActions.value).toEqual([]);
  });
});
