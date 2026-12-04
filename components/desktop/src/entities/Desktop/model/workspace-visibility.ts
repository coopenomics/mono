import type { RouteMeta, RouteRecordRaw } from 'vue-router';

/**
 * Есть ли у стола пункт меню: хотя бы одна страница, видимая по правам и не
 * скрытая. Скрытая страница (`meta.hidden`) пунктом меню не бывает и стол не
 * открывает: у «Стола заказов» скрытая страница «Подпись на месте» доступна
 * каждому пайщику, и стол заказчика показывался в меню до принятия программы
 * советом (487-46, 04.12.2026). По прямому адресу скрытая страница открывается
 * как прежде — доступ к маршруту решает гард, а не меню.
 */
export function workspaceHasMenuPage(
  children: RouteRecordRaw[],
  isPageVisible: (meta: RouteMeta | undefined) => boolean,
): boolean {
  return children.some((child) => {
    const meta = child.meta as (RouteMeta & { hidden?: boolean }) | undefined;
    return !meta?.hidden && isPageVisible(meta);
  });
}
