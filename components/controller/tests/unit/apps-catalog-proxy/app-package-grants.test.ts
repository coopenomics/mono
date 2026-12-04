/**
 * Права страниц стола приложения-наследника (03.12.2026, 487-46).
 *
 * «Стол заказов» после выноса показывает стол рамкой, и сборка стола ядра о нём
 * не знает. Права пайщика ядро прикладывает к списку фронтов: тот же сетевой
 * поставщик прав, тот же контекст — роль, статус, настройка строки расширения.
 */
import type { IDesktopGrantsHook, InnerDesktopGrantsContext } from '@coopenomics/innercoop';
import { AppPackageGrantsService } from '../../../src/extensions/apps-catalog-proxy/application/services/app-package-grants.service';
import { AppsCatalogInstallScriptController } from '../../../src/extensions/apps-catalog-proxy/application/controllers/install-script.controller';
import type { LegacyExtensionData } from '../../../src/extensions/apps-catalog-proxy/application/services/legacy-data.catalog';

const PACKAGE = '@voskhod/marketplace';
const MEMBER = { username: 'ivanov', userRole: 'user', userStatus: 'active' };

function hook(grants: string[] | Error): IDesktopGrantsHook & { resolveGrants: jest.Mock } {
  return {
    extensionName: 'market',
    resolveGrants: jest.fn(async (_ctx: InnerDesktopGrantsContext) => {
      if (grants instanceof Error) throw grants;
      return grants;
    }),
  };
}

function service(legacy: Record<string, LegacyExtensionData>, config: Record<string, unknown> | null = { is_cpp_accepted: true }) {
  const extensions = { findByName: jest.fn(async () => (config ? { name: 'market', config } : null)) };
  return { svc: new AppPackageGrantsService(extensions as any, legacy), extensions };
}

const removed: Record<string, LegacyExtensionData> = { market: { heirs: [PACKAGE], tables: [] } };

describe('AppPackageGrantsService', () => {
  it('happy: наследник вынесенного расширения получает права поставщика с контекстом пайщика и настройкой строки', async () => {
    const { svc, extensions } = service(removed);
    const market = hook(['Order:create', 'Offer:create:own', 'Order:create']);
    svc.register(market);
    await expect(svc.grantsFor(PACKAGE, MEMBER)).resolves.toEqual(['Order:create', 'Offer:create:own']);
    expect(extensions.findByName).toHaveBeenCalledWith('market');
    expect(market.resolveGrants).toHaveBeenCalledWith({
      coopname: expect.any(String),
      username: 'ivanov',
      userRole: 'user',
      userStatus: 'active',
      config: { is_cpp_accepted: true },
    });
  });

  it('side: строки расширения нет — поставщик получает контекст без настройки', async () => {
    const { svc } = service(removed, null);
    const market = hook(['Onboarding:coop']);
    svc.register(market);
    await expect(svc.grantsFor(PACKAGE, MEMBER)).resolves.toEqual(['Onboarding:coop']);
    expect(market.resolveGrants.mock.calls[0][0].config).toBeUndefined();
  });

  it('break: расширение ещё в ядре (embedded) — права отдаёт сборка стола, у пакета их нет', async () => {
    const { svc } = service({ market: { heirs: [PACKAGE], tables: [], embedded: true } });
    const market = hook(['Order:create']);
    svc.register(market);
    await expect(svc.grantsFor(PACKAGE, MEMBER)).resolves.toEqual([]);
    expect(market.resolveGrants).not.toHaveBeenCalled();
  });

  it('break: пакет не наследник — прав нет, поставщик не вызывается', async () => {
    const { svc } = service(removed);
    const market = hook(['Order:create']);
    svc.register(market);
    await expect(svc.grantsFor('@voskhod/greetings', MEMBER)).resolves.toEqual([]);
    expect(market.resolveGrants).not.toHaveBeenCalled();
  });

  it('break: гость без имени — прав нет', async () => {
    const { svc } = service(removed);
    const market = hook(['Order:create']);
    svc.register(market);
    await expect(svc.grantsFor(PACKAGE, {})).resolves.toEqual([]);
    expect(market.resolveGrants).not.toHaveBeenCalled();
  });

  it('break: поставщик не зарегистрирован — прав нет', async () => {
    const { svc } = service(removed);
    await expect(svc.grantsFor(PACKAGE, MEMBER)).resolves.toEqual([]);
  });

  it('break: поставщик упал — прав нет, список фронтов собирается', async () => {
    const { svc } = service(removed);
    svc.register(hook(new Error('приложение не ответило')));
    await expect(svc.grantsFor(PACKAGE, MEMBER)).resolves.toEqual([]);
  });
});

describe('installed-frontends: права пакета в списке фронтов', () => {
  const item = (packageId: string) => ({ packageId, scope: 'voskhod', name: packageId.split('/')[1], version: '0.1.0', sha256: 'a'.repeat(64), cachedAt: '2026-12-03' });

  function controller(grantsFor: jest.Mock) {
    const catalog = { listInstalledFrontends: jest.fn(async () => [item(PACKAGE), item('@voskhod/greetings'), item('@voskhod/off')]) };
    const state = { disabledPackageIds: jest.fn(async () => new Set(['@voskhod/off'])) };
    const packageGrants = { grantsFor };
    // Права рамки: карта — только у «Стола заказов».
    const frameCapabilities = { capabilitiesOf: jest.fn(async (packageId: string) => (packageId === PACKAGE ? ['maps.yandex'] : [])) };
    return new AppsCatalogInstallScriptController(
      catalog as any, state as any, {} as any, {} as any, {} as any, {} as any, {} as any, packageGrants as any, frameCapabilities as any, {} as any,
    );
  }

  it('happy: у каждого включённого пакета — права пайщика из запроса', async () => {
    const grantsFor = jest.fn(async (packageId: string) => (packageId === PACKAGE ? ['Order:create'] : []));
    const { items } = await controller(grantsFor).installedFrontends({ user: { username: 'ivanov', role: 'user', status: 'active' } });
    expect(items.map((i) => [i.packageId, i.grants, i.frameCapabilities])).toEqual([
      [PACKAGE, ['Order:create'], ['maps.yandex']],
      ['@voskhod/greetings', [], []],
    ]);
    expect(grantsFor).toHaveBeenCalledWith(PACKAGE, { username: 'ivanov', userRole: 'user', userStatus: 'active' });
  });

  it('break: запрос без пайщика — права спрашиваются без имени, выключенный пакет не попадает в список', async () => {
    const grantsFor = jest.fn(async () => []);
    const { items } = await controller(grantsFor).installedFrontends({});
    expect(items.map((i) => i.packageId)).toEqual([PACKAGE, '@voskhod/greetings']);
    expect(grantsFor).toHaveBeenCalledWith(PACKAGE, { username: undefined, userRole: undefined, userStatus: undefined });
  });
});
