/**
 * Переключатель столов (слово владельца 04.12.2026): приложение, у которого
 * столов больше одного, стоит под своим заголовком, даже когда пайщику виден
 * один стол. Одиночный «Стол администратора» Стола заказов сливался со столами
 * других приложений. Приложение с одним столом — в общем списке без заголовка.
 */
import { describe, expect, it } from 'vitest';
import type { CommandPaletteWorkspace } from 'src/shared/ui/domain/CommandPalette/CommandPalette.types';
import { groupDesksByApp } from 'src/shared/ui/domain/CommandPalette/desk-groups';

const desk = (name: string, title: string, app?: { name: string; title?: string; desks?: number }) =>
  ({ name, title, icon: 'desk', pages: [], appName: app?.name, appTitle: app?.title, appDeskCount: app?.desks }) as unknown as CommandPaletteWorkspace;

const shape = (groups: ReturnType<typeof groupDesksByApp>) => groups.map((g) => [g.title, g.workspaces.map((w) => w.name)]);

describe('группы столов в переключателе', () => {
  it('happy: у приложения четыре стола, пайщику виден один — стол под заголовком приложения', () => {
    const groups = groupDesksByApp([
      desk('soviet', 'Стол Совета', { name: 'soviet', title: 'Стол Совета', desks: 1 }),
      desk('market-admin', 'Стол администратора', { name: '@voskhod/marketplace', title: 'Стол заказов', desks: 4 }),
    ]);
    expect(shape(groups)).toEqual([
      ['', ['soviet']],
      ['Стол заказов', ['market-admin']],
    ]);
  });

  it('side: приложение с одним столом — общий список без заголовка', () => {
    const groups = groupDesksByApp([
      desk('soviet', 'Стол Совета', { name: 'soviet', title: 'Стол Совета', desks: 1 }),
      desk('chairman', 'Стол Председателя'),
    ]);
    expect(shape(groups)).toEqual([['', ['soviet', 'chairman']]]);
  });

  it('side: столы одного приложения — одна группа; без числа столов считаются видимые', () => {
    const groups = groupDesksByApp([
      desk('dev', 'Стол разработчика', { name: 'devapp', title: 'Стол разработчика' }),
      desk('dev-admin', 'Стол администратора', { name: 'devapp', title: 'Стол разработчика' }),
    ]);
    expect(shape(groups)).toEqual([['Стол разработчика', ['dev', 'dev-admin']]]);
  });

  it('break: без названия приложения заголовок — название стола, не служебное имя', () => {
    const [group] = groupDesksByApp([desk('market-admin', 'Стол администратора', { name: '@voskhod/marketplace', title: '  ', desks: 4 })]);
    expect(group.title).toBe('Стол администратора');
  });

  it('side: столов нет — групп нет', () => {
    expect(groupDesksByApp([])).toEqual([]);
  });
});
