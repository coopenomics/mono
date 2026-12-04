import type { CommandPaletteWorkspace } from './CommandPalette.types';

export interface DeskGroup {
  key: string;
  /** Заголовок группы — название приложения; у общего списка заголовка нет */
  title: string;
  workspaces: CommandPaletteWorkspace[];
}

/**
 * Столы по приложениям. Приложение, у которого столов больше одного, получает
 * свою группу с заголовком — даже когда пайщику по правам виден один стол:
 * иначе «Стол администратора» Стола заказов стоял в общем списке, и не было
 * видно, чей он (слово владельца 04.12.2026). Столы приложений с одним столом
 * идут первым общим списком без заголовка: название приложения у них обычно
 * совпадает с названием стола, и заголовок над одной строкой его повторял бы.
 */
export function groupDesksByApp(workspaces: CommandPaletteWorkspace[]): DeskGroup[] {
  const byApp = new Map<string, CommandPaletteWorkspace[]>();
  for (const ws of workspaces) {
    const key = ws.appName ?? `ws:${ws.name}`;
    byApp.set(key, [...(byApp.get(key) ?? []), ws]);
  }
  const common: DeskGroup = { key: 'common', title: '', workspaces: [] };
  const apps: DeskGroup[] = [];
  for (const [key, list] of byApp) {
    const desks = Math.max(list.length, list[0].appDeskCount ?? 0);
    if (desks > 1) apps.push({ key, title: list[0].appTitle?.trim() || list[0].title, workspaces: list });
    else common.workspaces.push(...list);
  }
  return [common, ...apps].filter((group) => group.workspaces.length);
}
