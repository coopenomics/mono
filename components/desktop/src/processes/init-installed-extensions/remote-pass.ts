import type { Pinia } from 'pinia';
import type { Router } from 'vue-router';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { useSessionStore } from 'src/entities/Session';
import { frameGrantsFor } from './frame-descriptor';
import { installRemoteExtensions, type RemotePackageWorkspaces } from './remote-loader';

// Модуль без зависимости от реестра расширений: его импортируют виджеты
// страниц приложений, а реестр импортирует эти страницы (см. index.ts).

/**
 * Проход по приложениям каталога: столы установленных и включённых пакетов
 * встают в меню, столы выключенных и отменённых снимаются. Сервер о столах
 * пакетов не знает, поэтому стол регистрирует их сам (26.10.2026). Проход
 * идемпотентен: его зовут при загрузке, по таймеру и сразу после подписки
 * или переключения приложения — чтобы стол появлялся без ожидания.
 */
export async function runRemotePass(router: Router, pinia?: Pinia): Promise<void> {
  const store = useDesktopStore(pinia);
  const session = useSessionStore(pinia);
  // Права на столы приложений по роли пайщика: совет и председатель видят
  // столы своего уровня доступа (описатель фронта, workspace.access).
  // Гость прав пайщика не получает: ему видны только гостевые страницы
  // (`guest` в описателе), иначе страницы пайщиков открылись бы без входа.
  const grants = session.isAuth ? frameGrantsFor({ chairman: session.isChairman, council: session.isMember }) : [];
  try {
    const coopname = (store as any).currentCoopname ?? '';
    const packages = await installRemoteExtensions(coopname, router);
    // Узел не ответил — список неизвестен: столы приложений остаются как были
    // (04.12.2026). Снимает стол только ответ узла без пакета.
    if (packages === null) return;
    const names = new Set<string>();
    for (const pkg of packages) addPackageWorkspaces(router, pkg, grants, names, store);
    store.keepRemoteWorkspaces(names);
  } catch (err) {
    console.error('[init-installed-extensions] remote pass failed:', err);
  }
}

/** Столы одного пакета — в меню и в роутер; имена столов — в `names`. */
function addPackageWorkspaces(
  router: Router,
  pkg: RemotePackageWorkspaces,
  grants: string[],
  names: Set<string>,
  store: ReturnType<typeof useDesktopStore>,
): void {
  for (const config of pkg.configs) {
    if (!config?.routes?.length) continue;
    // install.js пакета может назвать стол либо `workspace`, либо только
    // `extension_name` — берём первое, что есть, иначе имя пакета.
    const name = String(config.workspace || config.extension_name || pkg.packageId);
    names.add(name);
    // Стол возвращает маршруты в каноне платформы (родитель с дочерними
    // страницами) — в роутер встают именно они, а не сырой список пакета.
    const routes = store.ensureRemoteWorkspace({
      name,
      title: String(config.title || name),
      appTitle: config.app_title,
      extension_name: pkg.packageId,
      icon: (config as { icon?: string }).icon,
      defaultRoute: config.defaultRoute,
      routes: config.routes as any,
      // Права из таблицы прав приложения (487-46) — вместе с правами роли.
      grants: [...grants, ...pkg.grants],
    });
    if (!router.getRoutes().some((r) => r.name === 'base')) continue;
    for (const r of routes) {
      const hasParent = r.name != null && router.hasRoute(r.name);
      const childNames = (r.children ?? [])
        .map((c) => c.name)
        .filter((n): n is string | symbol => n != null);
      const missingChild = childNames.some((n) => !router.hasRoute(n));
      if (!hasParent || missingChild) {
        if (hasParent && r.name != null) router.removeRoute(r.name);
        router.addRoute('base', r);
      }
    }
  }
}
