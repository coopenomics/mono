/**
 * Места приложения каталога на экранах стола ядра (487-46): число у пункта
 * меню, вкладка на странице кооперативного участка, окно поверх стола.
 *
 * Встроенное расширение вписывало их в реестры ядра из своего `install.ts`
 * (`registerMenuBadge`, `registerBranchTab`, `registerGlobalOverlay`). Код
 * приложения каталога в окне стола не выполняется, поэтому места объявляет
 * описатель фронта, а реестры заполняет стол: ответы даёт бэкенд приложения
 * запросом токеном приложения, содержимое вкладки и окна — рамка страницы
 * приложения. Одно правило для всех приложений каталога.
 */
import { defineComponent, h, markRaw, shallowReactive } from 'vue';
import { registerMenuBadge, refreshMenuBadges } from 'src/shared/lib/menuBadges';
import { registerBranchTab } from 'src/shared/lib/branch-tabs';
import { registerGlobalOverlay } from 'src/shared/lib/overlays';
import { registerLiveReload, type ChainTableRef } from 'src/shared/lib/realtime';
import {
  AppOverlayHost,
  IsolatedAppFrame,
  appField,
  liveTableRef,
  type FrameDescriptor,
  type FrameSurfaceQuery,
  type FrameView,
} from 'src/widgets/IsolatedAppFrame';

/** Таблицы ленты запроса: таблицы базы приложения — под именем пакета, таблицы ядра — как есть. */
function surfaceTables(query: FrameSurfaceQuery, packageId: string): ChainTableRef[] {
  return query.tables.map((table) => liveTableRef(table, packageId));
}

/**
 * Вид рамки последней подключённой версии пакета (05.12.2026).
 *
 * Реестры мест пишут запись один раз за сеанс. Окно поверх стола и вкладка
 * участка держали вид первой версии: после обновления «Стола заказов» с 0.2.18
 * на 0.2.20 без перезагрузки окно жило с перечнем операций ядра версии 0.2.18
 * (пустым), и стол отказывал рамке в каждом запросе ядра — «Приложение
 * запросило операцию ядра вне своего перечня» на любой странице. Места читают
 * вид из этой таблицы при отрисовке: места показывают новую версию вместе со столом.
 */
const latestViews = shallowReactive(new Map<string, FrameView>());

/** Вид рамки пакета для мест стола: последней подключённой версии. */
export function surfaceView(packageId: string): FrameView | undefined {
  return latestViews.get(packageId);
}

/** Рамка страницы приложения вне маршрута стола: вкладка участка получает свой участок. */
function branchTabFrame(packageId: string, page: string) {
  return markRaw(
    defineComponent({
      name: 'AppBranchTab',
      props: { braname: { type: String, required: true } },
      setup: (props) => () => {
        const view = surfaceView(packageId);
        return view ? h(IsolatedAppFrame, { ...view, fixedPage: { page, params: { braname: props.braname } } }) : null;
      },
    }),
  );
}

/** Окно приложения поверх стола: хозяин окна сам спрашивает приложение и держит рамку. */
function overlayHost(packageId: string, overlay: FrameDescriptor['overlays'][number]) {
  return markRaw(
    defineComponent({
      name: 'AppOverlay',
      setup: () => () => {
        const view = surfaceView(packageId);
        return view ? h(AppOverlayHost, { frame: view, overlay }) : null;
      },
    }),
  );
}

/**
 * Вписать места приложения в реестры стола. Реестры не повторяют запись с
 * тем же ключом: запись реестра остаётся прежней, а вид рамки места берут
 * последней подключённой версии (`surfaceView`).
 */
export function registerFrameSurfaces(packageId: string, descriptor: FrameDescriptor, src: string | null): void {
  const pages = descriptor.workspaces.flatMap((workspace) => workspace.pages);
  const view: FrameView = {
    packageId,
    title: descriptor.workspace.title,
    html: descriptor.html ?? '',
    src,
    workspace: descriptor.workspace.name,
    pages,
    coreOperations: descriptor.coreOperations,
    chainTables: descriptor.chainTables,
  };
  latestViews.set(packageId, view);

  for (const page of pages) {
    const badge = page.badge;
    if (!badge) continue;
    // Имя маршрута страницы — `<стол>-<страница>`, как в frame-descriptor.ts.
    const routeName = `${page.workspace}-${page.name}`;
    registerMenuBadge(routeName, async () => {
      const count = Number(await appField<number>(packageId, badge.query));
      return Number.isFinite(count) && count > 0 ? count : 0;
    });
    if (badge.tables.length) registerLiveReload(surfaceTables(badge, packageId), () => refreshMenuBadges([routeName]));
  }

  for (const tab of descriptor.branchTabs) {
    registerBranchTab({
      id: `${descriptor.workspace.name}:${tab.id}`,
      // Вкладка видна, когда приложение установлено: стол сверяет её по первому столу приложения.
      extension: descriptor.workspace.name,
      label: tab.title,
      icon: tab.icon,
      component: branchTabFrame(packageId, tab.page),
      isInvolved: async (braname) => (await appField<boolean>(packageId, tab.involved.query, braname)) === true,
      liveTables: surfaceTables(tab.involved, packageId),
    });
  }

  for (const overlay of descriptor.overlays) {
    registerGlobalOverlay(`${packageId}:${overlay.id}`, overlayHost(packageId, overlay));
  }
}
