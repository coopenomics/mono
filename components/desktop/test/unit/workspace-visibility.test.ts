/**
 * Стол в меню виден, когда у него есть пункт меню, доступный по правам (487-46,
 * 04.12.2026). Скрытая страница «Подпись на месте» Стола заказов доступна каждому
 * пайщику, и стол заказчика показывался до принятия программы советом.
 */
import { describe, expect, it } from 'vitest';
import type { RouteMeta, RouteRecordRaw } from 'vue-router';
import { workspaceHasMenuPage } from 'src/entities/Desktop/model/workspace-visibility';

const page = (name: string, meta: Record<string, unknown>): RouteRecordRaw =>
  ({ name, path: name, component: {}, meta }) as unknown as RouteRecordRaw;

const grants = (...granted: string[]) => (meta: RouteMeta | undefined) =>
  granted.includes((meta as { requires?: string } | undefined)?.requires ?? '');

describe('видимость стола в меню', () => {
  it('happy: стол с доступной страницей меню виден', () => {
    const children = [page('catalog', { requires: 'Order:create' }), page('onsite-gate', { requires: 'Membership:read:own', hidden: true })];
    expect(workspaceHasMenuPage(children, grants('Order:create', 'Membership:read:own'))).toBe(true);
  });

  it('break: доступна только скрытая страница — стола в меню нет', () => {
    const children = [page('catalog', { requires: 'Order:create' }), page('onsite-gate', { requires: 'Membership:read:own', hidden: true })];
    expect(workspaceHasMenuPage(children, grants('Membership:read:own'))).toBe(false);
  });

  it('break: страница меню без выданного права стол не открывает', () => {
    expect(workspaceHasMenuPage([page('catalog', { requires: 'Order:create' })], grants())).toBe(false);
  });

  it('side: стол без страниц не виден', () => {
    expect(workspaceHasMenuPage([], grants('Order:create'))).toBe(false);
  });
});
