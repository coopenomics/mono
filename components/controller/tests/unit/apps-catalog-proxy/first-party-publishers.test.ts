/**
 * Первые приложения платформы (487-42): пакеты, вынесенные из ядра, узел
 * кооператива-владельца scope при включении стола разработчика назначает
 * председателю. Пакет сразу виден в «Моих пакетах», и председатель
 * назначает цену без ручной регистрации. Узлы других кооперативов перечень
 * не трогают; сбой справочника запуск стола не роняет.
 */
import { configurePlatformSettings } from '@coopenomics/extension-kit';
import { DeveloperExtension } from '~/extensions/apps-catalog-proxy/developer-extension';
import { firstPartyPackagesOf } from '~/extensions/apps-catalog-proxy/application/services/first-party-publishers';

function extensionFor(coopname: string, chairmen: string[] | Error) {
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
  const extension = new DeveloperExtension({} as any, logger, publishers, users);
  return { extension, added, warnings, users };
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
