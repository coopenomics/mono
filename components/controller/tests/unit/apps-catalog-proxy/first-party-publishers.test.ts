/**
 * Первые приложения платформы (487-42): пакеты, вынесенные из ядра, узел
 * кооператива-владельца scope при включении стола разработчика назначает
 * председателю. Пакет сразу виден в «Моих пакетах», и председатель
 * назначает цену без ручной регистрации. Узлы других кооперативов перечень
 * не трогают; сбой справочника запуск стола не роняет.
 */
import { configurePlatformSettings } from '@coopenomics/extension-kit';
import { DeveloperExtension, publisherDisplayName } from '~/extensions/apps-catalog-proxy/developer-extension';
import { firstPartyPackagesOf } from '~/extensions/apps-catalog-proxy/application/services/first-party-publishers';

function extensionFor(
  coopname: string,
  chairmen: string[] | Error,
  vars: { coopname: string; name: string; shortAbbr: string } | null | Error = { coopname, name: 'ВОСХОД', shortAbbr: 'ПК' },
) {
  configurePlatformSettings({ coopname, blockchain: {} } as any);
  const added: Array<{ username: string; packageId: string; addedBy: string }> = [];
  const warnings: string[] = [];
  const logger = { setContext: () => undefined, warn: (m: string) => warnings.push(m), log: () => undefined } as any;
  const publishers = { add: async (input: any) => (added.push(input), input) } as any;
  const users = {
    findByRoles: jest.fn(async (roles: string[]) => {
      if (chairmen instanceof Error) throw chairmen;
      expect(roles).toEqual(['chairman']);
      return chairmen.map((username) => ({ username, email: '', role: 'chairman' }));
    }),
  } as any;
  const sentNames: string[] = [];
  const varsPort = {
    get: async () => {
      if (vars instanceof Error) throw vars;
      return vars;
    },
  } as any;
  const catalog = { setPublisherDisplayName: async (name: string) => (sentNames.push(name), true) } as any;
  const extension = new DeveloperExtension({} as any, logger, publishers, users, varsPort, catalog);
  return { extension, added, warnings, users, sentNames };
}

describe('первые приложения платформы — издатель на узле владельца scope', () => {
  it('happy: узел ВОСХОДа назначает председателя издателем вынесенных пакетов', async () => {
    const { extension, added } = extensionFor('voskhod', ['ant']);
    await extension.initialize();
    expect(added).toEqual([{ username: 'ant', packageId: '@voskhod/greetings', addedBy: 'voskhod' }]);
  });

  it('side: узел другого кооператива перечень не трогает и справочник не спрашивает', async () => {
    const { extension, added, users } = extensionFor('partner1', ['ivan']);
    await extension.initialize();
    expect(added).toEqual([]);
    expect(users.findByRoles).not.toHaveBeenCalled();
  });

  it('side: scope сверяется целиком — кооператив с похожим именем пакеты не получает', () => {
    expect(firstPartyPackagesOf('voskho', ['@voskhod/greetings'])).toEqual([]);
    expect(firstPartyPackagesOf('voskhod', ['@voskhod/greetings', '@other/app'])).toEqual(['@voskhod/greetings']);
  });

  it('break: справочник пользователей недоступен — предупреждение в журнале, стол запускается', async () => {
    const { extension, added, warnings } = extensionFor('voskhod', new Error('база недоступна'));
    await expect(extension.initialize()).resolves.toBeUndefined();
    expect(added).toEqual([]);
    expect(warnings[0]).toMatch(/база недоступна/);
  });
});

describe('наименование издателя в каталоге (487-42)', () => {
  it('happy: стол разработчика передаёт каталогу сокращённое наименование кооператива', async () => {
    const { extension, sentNames } = extensionFor('voskhod', ['ant']);
    await extension.initialize();
    expect(sentNames).toEqual(['ПК «ВОСХОД»']);
  });

  it('side: название уже в кавычках — кавычки не удваиваются; без краткой формы — только название', () => {
    expect(publisherDisplayName('ПК', '«Восход»')).toBe('ПК «Восход»');
    expect(publisherDisplayName('', 'Восход')).toBe('Восход');
  });

  it('break: реквизитов нет либо они не прочитаны — наименование не передаётся, назначение издателей идёт', async () => {
    const empty = extensionFor('voskhod', ['ant'], null);
    await empty.extension.initialize();
    expect(empty.sentNames).toEqual([]);
    expect(empty.added).toHaveLength(1);

    const failing = extensionFor('voskhod', ['ant'], new Error('база недоступна'));
    await expect(failing.extension.initialize()).resolves.toBeUndefined();
    expect(failing.sentNames).toEqual([]);
    expect(failing.warnings[0]).toMatch(/наименование издателя/);
    expect(failing.added).toHaveLength(1);
  });
});
