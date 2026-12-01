import { ref, onBeforeUnmount, type Component, markRaw } from 'vue';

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

  const registerAction = (action: HeaderAction) => {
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
    const index = headerActions.value.findIndex((a) => a.id === actionId);
    if (index > -1) headerActions.value.splice(index, 1);
    const registeredIndex = registeredActions.value.indexOf(actionId);
    if (registeredIndex > -1) registeredActions.value.splice(registeredIndex, 1);
  };

  /** Снять все кнопки шапки — явная команда страницы, а не размонтирование компонента. */
  const clearActions = () => {
    headerActions.value.splice(0, headerActions.value.length);
    registeredActions.value = [];
  };

  /** Снять только кнопки этой области. */
  const disposeOwn = () => {
    for (const id of [...registeredActions.value]) unregisterAction(id);
  };

  return { registerAction, unregisterAction, clearActions, disposeOwn };
}

export const useHeaderActions = () => {
  const scope = createHeaderActionsScope();
  onBeforeUnmount(scope.disposeOwn);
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
