import type { Router } from 'vue-router';
import { BranchContract, SovietContract, WalletContract } from 'cooptypes';
import { liveTable, registerLiveReload } from 'src/shared/lib/realtime';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { useSessionStore } from 'src/entities/Session';
import { useInitExtensionsProcess, runRemotePass } from './index';

let registered = false;

/**
 * Рабочий стол пайщика (столы, меню, гранты) живёт по ленте изменений.
 * Состав столов меняют установка и подключение расширений, гранты — роль
 * пайщика, его статус в кооперативе, подписанные соглашения и участие в
 * программах, а у Стола заказов — ещё корзина с пунктом выдачи, реестр
 * поставщиков и председатели участков; у образования — договор преподавателя
 * и назначение администратором. Без этого новый стол или снятое право
 * появлялись только после перезагрузки страницы.
 */
export function registerDesktopLive(router: Router): void {
  if (registered) return;
  registered = true;
  registerLiveReload(
    [
      { code: 'core', table: 'extensions' },
      { code: 'core', table: 'users' },
      liveTable(SovietContract, SovietContract.Tables.Participants),
      liveTable(SovietContract, SovietContract.Tables.Agreements),
      liveTable(WalletContract, WalletContract.Tables.Users),
      liveTable(BranchContract, BranchContract.Tables.Branches),
      // Таблицы «Стола заказов» ведёт приложение каталога (487-46): права его
      // страниц рамка перечитывает сама командой моста grants.
      // Образование (@voskhod/edubridge, 487-44): стол преподавателя открывает договор.
      { code: '@voskhod/edubridge', table: 'edubridge_teacher_contracts' },
      // Роль, назначенная председателем, открывает страницы сразу.
      { code: 'core', table: 'role_assignments' },
    ],
    () => reloadDesktop(router),
  );
}

/**
 * Перечитать стол; стол, появившийся после подключения расширения, ещё без
 * маршрутов — их даёт установка расширений (повторный вызов безопасен: уже
 * зарегистрированные маршруты пропускаются).
 */
async function reloadDesktop(router: Router): Promise<void> {
  if (!useSessionStore().isAuth) return;
  const desktop = useDesktopStore();
  const before = new Set(desktop.currentDesktop?.workspaces.map((ws) => ws.name) ?? []);
  await desktop.loadDesktop();
  const appeared = desktop.currentDesktop?.workspaces.some((ws) => !before.has(ws.name));
  if (appeared) await useInitExtensionsProcess(router);
  // Смена ролей и соглашений влияет на права страниц приложений каталога
  // (например, снятие роли кассира закрывает «Сберкассу» без перезагрузки).
  else await runRemotePass(router);
}

/**
 * Восстановить стол после возврата бэкенда (перезапуск узла, обновление).
 * Если страница открылась, пока узел не отвечал, стол не загрузился и
 * расширения не привязали к нему маршруты («no current desktop»): меню и смена
 * стола пусты до перезагрузки страницы. Здесь — тот же путь, что на старте:
 * стол, маршруты расширений, меню, выбор стола. Повторный вызов безопасен.
 */
export async function restoreDesktop(router: Router): Promise<void> {
  const session = useSessionStore();
  if (!session.isAuth) return;
  const desktop = useDesktopStore();
  const hadWorkspaces = Boolean(desktop.currentDesktop?.workspaces?.length);
  await desktop.loadDesktop();
  const withoutRoutes = desktop.currentDesktop?.workspaces.some((ws) => !(ws as { routes?: unknown }).routes);
  if (withoutRoutes) await useInitExtensionsProcess(router);
  desktop.registerWorkspaceMenus(router);
  if (!hadWorkspaces && session.isFullyActive) desktop.selectDefaultWorkspace();
  desktop.syncActiveWorkspaceFromRoute(router.currentRoute.value.matched.map((r) => r.name ?? null));
}
