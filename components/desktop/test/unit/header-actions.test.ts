/**
 * Кнопки общей шапки стола (487-42): страница, рамка приложения и виджеты
 * делят один список. Размонтирование одного компонента снимало все кнопки шапки — и
 * кнопка «Создать шаблон» приложения в рамке пропадала, когда стол
 * пересоздавал рамку. Компонент снимает только свои кнопки.
 */
import { describe, expect, it } from 'vitest';
import { createHeaderActionsScope, useHeaderActionsReader } from 'src/shared/hooks/useHeaderActions';

const Button = { name: 'Button' };
const ids = () => useHeaderActionsReader().headerActions.value.map((a) => a.id);

describe('кнопки общей шапки стола', () => {
  it('break: размонтирование одного компонента не снимает кнопки другого', () => {
    const oldFrame = createHeaderActionsScope();
    const newFrame = createHeaderActionsScope();
    oldFrame.registerAction({ id: 'app-frame-1-create', component: Button });
    newFrame.registerAction({ id: 'app-frame-2-create', component: Button });

    oldFrame.disposeOwn();

    expect(ids()).toEqual(['app-frame-2-create']);
    newFrame.disposeOwn();
    expect(ids()).toEqual([]);
  });

  it('side: кнопки по порядку; повторная регистрация заменяет кнопку, а не удваивает', () => {
    const page = createHeaderActionsScope();
    page.registerAction({ id: 'b', component: Button, order: 2 });
    page.registerAction({ id: 'a', component: Button, order: 1 });
    page.registerAction({ id: 'b', component: Button, order: 2, props: { label: 'новая' } });
    expect(ids()).toEqual(['a', 'b']);
    page.disposeOwn();
    expect(ids()).toEqual([]);
  });

  it('side: явная очистка страницей снимает все кнопки шапки', () => {
    const page = createHeaderActionsScope();
    const widget = createHeaderActionsScope();
    page.registerAction({ id: 'p', component: Button });
    widget.registerAction({ id: 'w', component: Button });
    page.clearActions();
    expect(ids()).toEqual([]);
  });
});
