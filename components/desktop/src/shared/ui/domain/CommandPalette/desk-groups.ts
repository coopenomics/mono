import type { CommandPaletteWorkspace } from './CommandPalette.types';

export interface DeskGroup {
  key: string;
  /** Заголовок группы — название приложения, без него — название стола */
  title: string;
  workspaces: CommandPaletteWorkspace[];
}

/**
 * Столы по приложениям: каждое приложение — своя группа с заголовком, даже с
 * одним столом. Иначе одиночный стол приложения («Стол администратора» Стола
 * заказов) сливается со столами других приложений, и не видно, чей он (слово
 * владельца 04.12.2026). Порядок групп — порядок первого стола приложения.
 */
export function groupDesksByApp(workspaces: CommandPaletteWorkspace[]): DeskGroup[] {
  const byApp = new Map<string, CommandPaletteWorkspace[]>();
  for (const ws of workspaces) {
    const key = ws.appName ?? `ws:${ws.name}`;
    byApp.set(key, [...(byApp.get(key) ?? []), ws]);
  }
  return [...byApp].map(([key, list]) => ({
    key,
    title: list[0].appTitle?.trim() || list[0].title,
    workspaces: list,
  }));
}
