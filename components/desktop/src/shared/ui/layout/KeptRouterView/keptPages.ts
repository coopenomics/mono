import type { Component } from 'vue';
import type { RouteRecordNormalized } from 'vue-router';

/** Имя компонента страницы, по которому `KeepAlive` решает, хранить ли её. */
function componentName(component: Component | undefined): string | null {
  if (!component || typeof component !== 'object') return null;
  const named = component as { name?: string; __name?: string };
  return named.name ?? named.__name ?? null;
}

/** Имена страниц маршрутов с признаком `meta.keepAlive` — перечень для `KeepAlive.include`. */
export function keptPageNames(routes: readonly RouteRecordNormalized[]): string[] {
  const names = new Set<string>();
  for (const record of routes) {
    if (!record.meta?.keepAlive) continue;
    const name = componentName(record.components?.default as Component | undefined);
    if (name) names.add(name);
  }
  return [...names];
}
