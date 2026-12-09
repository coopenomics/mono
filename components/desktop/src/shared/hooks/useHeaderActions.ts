import { ref, onActivated, onBeforeUnmount, onDeactivated, type Component, markRaw } from 'vue';

export interface HeaderAction {
  id: string;
  component: Component;
  props?: Record<string, any>;
  order?: number;
}

const headerActions = ref<HeaderAction[]>([]);

/**
 * Область кнопок одного компонента в общей шапке: компонент регистрирует и
 * снимает свои кнопки; `disposeOwn` снимает только их. Общий список шапки
 * делят страница, рамка приложения и виджеты — «очистить всё» при
 * размонтировании одного стирало кнопки соседнего (487-42).
 */
export function createHeaderActionsScope() {
  const registeredActions = ref<string[]>([]);
  /** Кнопки области по имени: сохранённая за кадром страница возвращает их в шапку. */
  const ownActions = new Map<string, HeaderAction>();

  const registerAction = (action: HeaderAction) => {
    ownActions.set(action.id, action);
    const existingIndex = headerActions.value.findIndex((a) => a.id === action.id);
    const actionWithMarkRaw = { ...action, component: markRaw(action.component) };
    if (existingIndex > -1) {
      headerActions.value[existingIndex] = actionWithMarkRaw;
    } else {
      headerActions.value.push(actionWithMarkRaw);
    }
    headerActions.value.sort((a, b) => (a.order || 0) - (b.order || 0));
    if (!registeredActions.value.includes(action.id)) {
      registeredActions.value.push(action.id);
    }
  };

  const unregisterAction = (actionId: string) => {
    ownActions.delete(actionId);
    const index = headerActions.value.findIndex((a) => a.id === actionId);
    if (index > -1) headerActions.value.splice(index, 1);
    const registeredIndex = registeredActions.value.indexOf(actionId);
    if (registeredIndex > -1) registeredActions.value.splice(registeredIndex, 1);
  };

  /** Снять все кнопки шапки — явная команда страницы, а не размонтирование компонента. */
  const clearActions = () => {
    headerActions.value.splice(0, headerActions.value.length);
    registeredActions.value = [];
    ownActions.clear();
  };

  /** Снять только кнопки этой области. */
  const disposeOwn = () => {
    for (const id of [...registeredActions.value]) unregisterAction(id);
  };

  /**
   * Страница скрыта и сохранена (KeepAlive, 09.12.2026): её кнопки снимаются с
   * шапки, но область их помнит и `resume` возвращает их в шапку.
   */
  const suspend = () => {
    for (const id of [...registeredActions.value]) {
      const index = headerActions.value.findIndex((a) => a.id === id);
      if (index > -1) headerActions.value.splice(index, 1);
    }
    registeredActions.value = [];
  };

  /** Страница снова на экране: её кнопки возвращаются в шапку. */
  const resume = () => {
    for (const action of [...ownActions.values()]) registerAction(action);
  };

  return { registerAction, unregisterAction, clearActions, disposeOwn, suspend, resume };
}

export const useHeaderActions = () => {
  const scope = createHeaderActionsScope();
  onBeforeUnmount(scope.disposeOwn);
  // Страница-список, сохранённая между переходами: кнопки шапки — только пока она на экране.
  onDeactivated(scope.suspend);
  onActivated(scope.resume);
  return {
    headerActions: headerActions.value,
    registerAction: scope.registerAction,
    unregisterAction: scope.unregisterAction,
    clearActions: scope.clearActions,
  };
};

// Отдельный composable для чтения состояния (для MainHeader)
export const useHeaderActionsReader = () => {
  return {
    headerActions,
  };
};
