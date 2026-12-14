import { markRaw, shallowReactive, type Component } from 'vue';

export interface WorkspaceSwitcherActionEntry {
  id: string;
  component: Component;
}

const actions = shallowReactive<WorkspaceSwitcherActionEntry[]>([]);

/**
 * Реестр компактных кнопок-действий в строке «Сменить стол» (WorkspaceSwitcher).
 * Расширения регистрируют в реестр свою точку входа в `install.ts` и сами управляют видимостью.
 */
export function registerWorkspaceSwitcherAction(id: string, component: Component): void {
  if (actions.some((a) => a.id === id)) return;
  actions.push({ id, component: markRaw(component) });
}

export function getWorkspaceSwitcherActions(): WorkspaceSwitcherActionEntry[] {
  return actions;
}
