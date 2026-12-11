/**
 * Описатель изолированного фронта приложения каталога (487-18).
 *
 * Пакет поставляет фронт одним файлом. Прежний вид файла — сценарий
 * `install.js`, который стол выполнял в своём окне: код приложения получал
 * всё, что доступно столу, включая подпись от имени пайщика. Новый вид —
 * описатель: данные о рабочем столе и страница приложения. Стол такой файл не
 * выполняет, а показывает страницу в изолированной рамке.
 *
 *     { "coopenomicsFrontend": "frame",
 *       "workspace": { "name": "exampleapp", "title": "Example", "icon": "extension" },
 *       "html": "<!doctype html>…" }
 */
import { defineComponent, h, markRaw } from 'vue';
import type { IWorkspaceConfig } from 'src/shared/lib/types/workspace';
import {
  FRAME_ACCESS_GRANT,
  FrameAnchor,
  type FrameDescriptor,
  type FramePage,
  type FrameWorkspace,
} from 'src/widgets/IsolatedAppFrame';
import { BranchFrameHost } from 'src/widgets/BranchPage';


/** Пустой компонент дочернего маршрута: страницу рисует рамка родительского маршрута. */
const FramePageSlot = markRaw(defineComponent({ name: 'IsolatedAppPageSlot', setup: () => () => null }));

/**
 * Рабочий стол изолированного фронта. Код приложения в окне стола не
 * выполняется: страница маршрута — рамка стола с HTML приложения.
 *
 * Приложение со страницами (`workspace.pages`) получает родительский маршрут
 * с рамкой и дочерний маршрут на каждую страницу — из них стол строит меню.
 * Переход между дочерними маршрутами рамку не пересоздаёт: стол сообщает ей
 * открытую страницу событием `route` (487-39). Одностраничное приложение —
 * один маршрут, как прежде.
 */
export { frameGrantsFor } from 'src/widgets/IsolatedAppFrame';

export function frameWorkspace(packageId: string, descriptor: FrameDescriptor, src: string | null = null): IWorkspaceConfig[] {
  // Приложение с несколькими столами («Стол заказов», 487-46) получает стол
  // на каждый; рамка знает страницы всех столов и запрашивает переход по имени.
  // Описатель без списка столов (собран до 487-46) — один стол `workspace`.
  const workspaces = descriptor.workspaces ?? [descriptor.workspace];
  const allPages = workspaces.flatMap((workspace) => workspace.pages);
  return workspaces.map((workspace) => workspaceConfig(packageId, descriptor, workspace, allPages, src));
}

/** Право страницы: своё право приложения, затем свой уровень доступа, затем уровень стола. */
function pageRequires(page: FramePage, workspaceRequires: string): string {
  if (page.requires) return page.requires;
  return page.access ? FRAME_ACCESS_GRANT[page.access] : workspaceRequires;
}

/** Компонент страницы приложения: рамка, а у страниц участка — рамка под строкой роли участка. */
function frameComponent(
  packageId: string,
  descriptor: FrameDescriptor,
  workspace: FrameWorkspace,
  allPages: FramePage[],
  src: string | null,
) {
  const { name, title, pages } = workspace;
  // Приложение со страницами участка (вариант А, 03.12.2026): стол рисует над
  // рамкой строку роли и вкладки приложений, вовлечённых в участок.
  const hasBranchPages = pages.some((page) => page.branch !== null);
  return markRaw(
    defineComponent({
      name: 'IsolatedAppPage',
      setup: () => () => {
        // Окно приложения одно на все его столы и живёт в наборе окон макета
        // (487-46): страница ставит метку, окно встаёт поверх неё.
        const view = () =>
          h(FrameAnchor, {
            fill: hasBranchPages,
            view: {
              packageId,
              title,
              html: descriptor.html ?? '',
              src,
              workspace: name,
              pages: allPages,
              coreOperations: descriptor.coreOperations ?? [],
              chainTables: descriptor.chainTables ?? [],
            },
          });
        return hasBranchPages ? h(BranchFrameHost, { workspace: name, pages }, { default: view }) : view();
      },
    }),
  );
}

function workspaceConfig(
  packageId: string,
  descriptor: FrameDescriptor,
  workspace: FrameWorkspace,
  allPages: FramePage[],
  src: string | null,
): IWorkspaceConfig {
  const { name, title, icon, pages, access } = workspace;
  const requires = FRAME_ACCESS_GRANT[access];
  const frame = frameComponent(packageId, descriptor, workspace, allPages, src);
  const firstPage = pages.find((page) => !page.hidden);
  // Стол с гостевой страницей открывается без входа: страницы пайщика внутри
  // него закрыты своими правами и требованием входа (09.12.2026).
  const hasGuestPages = pages.some((page) => page.guest);
  // Многостраничное приложение стол берёт как есть, поэтому его адрес — под
  // кооперативом, как у встроенных (`/:coopname/<имя>`): без кооператива в
  // адресе стол скрывает левое меню столов (487-42, слово владельца
  // 01.12.2026). Одностраничное стол сам размещает под `/:coopname/<имя>`
  // (ensureRemoteWorkspace), его адрес остаётся относительным.
  const route = firstPage
    ? {
        path: `/:coopname/${name}`,
        name,
        component: frame,
        redirect: { name: `${name}-${firstPage.name}` },
        meta: { title, icon, requires, requiresAuth: !hasGuestPages },
        children: pages.map((page) => ({
          path: page.path,
          name: `${name}-${page.name}`,
          component: FramePageSlot,
          meta: {
            title: page.title,
            icon: page.icon,
            // Страница со своим правом или уровнем доступа скрыта от тех, кому он не дан.
            requires: pageRequires(page, requires),
            requiresAuth: !page.guest,
            ...(page.guest ? { guest: true } : {}),
            ...(page.gate ? { gate: true } : {}),
            ...(page.hidden ? { hidden: true } : {}),
            ...(page.menu ? { menuKey: `${name}-${page.menu}` } : {}),
          },
        })),
      }
    : { path: name, name: `${name}-home`, component: frame, meta: { title, icon, requires, requiresAuth: true } };
  const config = {
    extension_name: name,
    workspace: name,
    title,
    ...(descriptor.appTitle ? { app_title: descriptor.appTitle } : {}),
    icon,
    defaultRoute: firstPage ? `${name}-${firstPage.name}` : `${name}-home`,
    routes: [route],
  };
  return config as unknown as IWorkspaceConfig;
}
