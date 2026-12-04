/**
 * Переключатель столов: каждое приложение — своя группа с заголовком, даже с
 * одним столом (слово владельца 04.12.2026). Одиночный «Стол администратора»
 * Стола заказов сливался со столами других приложений.
 */
import { describe, expect, it } from 'vitest';
import type { CommandPaletteWorkspace } from 'src/shared/ui/domain/CommandPalette/CommandPalette.types';
import { groupDesksByApp } from 'src/shared/ui/domain/CommandPalette/desk-groups';

const desk = (name: string, title: string, appName?: string, appTitle?: string) =>
  ({ name, title, icon: 'desk', pages: [], appName, appTitle }) as unknown as CommandPaletteWorkspace;

describe('группы столов в переключателе', () => {
  it('happy: одиночный стол приложения получает заголовок приложения', () => {
    const groups = groupDesksByApp([desk('soviet', 'Стол Совета', 'soviet', 'Стол Совета'), desk('market-admin', 'Стол администратора', '@voskhod/marketplace', 'Стол заказов')]);
    expect(groups.map((g) => [g.title, g.workspaces.map((w) => w.name)])).toEqual([
      ['Стол Совета', ['soviet']],
      ['Стол заказов', ['market-admin']],
    ]);
  });

  it('side: столы одного приложения — одна группа в порядке первого стола', () => {
    const groups = groupDesksByApp([desk('dev', 'Стол разработчика', 'devapp', 'Стол разработчика'), desk('council', 'Стол Совета', 'soviet', 'Совет'), desk('dev-admin', 'Стол администратора', 'devapp', 'Стол разработчика')]);
    expect(groups.map((g) => [g.title, g.workspaces.map((w) => w.name)])).toEqual([
      ['Стол разработчика', ['dev', 'dev-admin']],
      ['Совет', ['council']],
    ]);
  });

  it('break: без названия приложения заголовок — название стола, не служебное имя', () => {
    const [group] = groupDesksByApp([desk('chairman', 'Стол Председателя', undefined, '  ')]);
    expect(group.title).toBe('Стол Председателя');
    expect(group.key).toBe('ws:chairman');
  });

  it('side: столов нет — групп нет', () => {
    expect(groupDesksByApp([])).toEqual([]);
  });
});
