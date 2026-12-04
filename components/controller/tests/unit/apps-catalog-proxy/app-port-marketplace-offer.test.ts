/**
 * Хук оферты Стола заказов в потоке вступления после выноса Стола заказов в
 * приложение каталога (03.12.2026, 487-46): ядро зовёт приложение через
 * посредника портов, без приложения пайщик вступает без оферты.
 */
import { MARKETPLACE_OFFER_APP_PORT_NAME } from '@coopenomics/innercoop';
import { AppPortMarketplaceOffer } from '~/extensions/apps-catalog-proxy/application/services/app-port-marketplace-offer';
import { AppHooksRegistrar } from '~/extensions/apps-catalog-proxy/application/services/app-hooks.registrar';
import { AppPortNotConnectedError } from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';
import { RegistrationDocumentParametersRegistry } from '~/domain/registration/services/registration-document-parameters.registry';
import { AppPortMarketplaceDesktopGrants } from '~/extensions/apps-catalog-proxy/application/services/app-port-marketplace-desktop-grants';
import { LEGACY_EXTENSION_DATA } from '~/extensions/apps-catalog-proxy/application/services/legacy-data.catalog';

describe('хук оферты Стола заказов через приложение', () => {
  it('happy: ядро зовёт порт приложения marketplace-offer с кооперативом и пайщиком', async () => {
    const catalog = { callAppPort: jest.fn(async () => null) };
    await new AppPortMarketplaceOffer(catalog as any).generateMarketplaceOfferParameters('voskhod', 'ivan');
    expect(MARKETPLACE_OFFER_APP_PORT_NAME).toBe('marketplace-offer');
    expect(catalog.callAppPort).toHaveBeenCalledWith('marketplace-offer', 'generateMarketplaceOfferParameters', ['voskhod', 'ivan']);
  });

  it('side: приложения нет или оно выключено — параметры не готовятся, вступление продолжается без ошибки', async () => {
    const catalog = { callAppPort: jest.fn(async () => { throw new AppPortNotConnectedError('marketplace-offer'); }) };
    await expect(new AppPortMarketplaceOffer(catalog as any).generateMarketplaceOfferParameters('voskhod', 'ivan')).resolves.toBeUndefined();
  });

  it('break: приложение ответило ошибкой — отказ передаётся потоку вступления', async () => {
    const catalog = { callAppPort: jest.fn(async () => { throw new Error('поставщик упал'); }) };
    await expect(new AppPortMarketplaceOffer(catalog as any).generateMarketplaceOfferParameters('voskhod', 'ivan')).rejects.toThrow('поставщик упал');
  });

  it('side: сетевой хук лежит в слоте после запуска модуля; расширение в монолите заменяет его своим', () => {
    const registry = new RegistrationDocumentParametersRegistry();
    new AppHooksRegistrar(registry, { register: jest.fn() }, { callAppPort: jest.fn() } as any, { register: jest.fn() } as any).onModuleInit();
    expect(registry.marketplaceParameters()).toBeInstanceOf(AppPortMarketplaceOffer);
    const own = { generateMarketplaceOfferParameters: jest.fn(async () => undefined) };
    registry.registerMarketplaceHook(own);
    expect(registry.marketplaceParameters()).toBe(own);
  });
});

describe('права стола «Стола заказов» через приложение', () => {
  const ctx = { coopname: 'voskhod', username: 'ivan', userRole: 'user', userStatus: 'active', config: { coopAcceptance: { accepted: true } } };

  it('happy: ядро спрашивает приложение с контекстом стола и отдаёт его права под именем market', async () => {
    const catalog = { callAppPort: jest.fn(async () => ['Order:read:own', 'Offer:create']) };
    const hook = new AppPortMarketplaceDesktopGrants(catalog as any);
    expect(hook.extensionName).toBe('market');
    await expect(hook.resolveGrants(ctx)).resolves.toEqual(['Order:read:own', 'Offer:create']);
    expect(catalog.callAppPort).toHaveBeenCalledWith('marketplace-desktop-grants', 'resolveGrants', [ctx], undefined, 3000);
  });

  it('side: приложения нет — прав нет, стол собирается', async () => {
    const catalog = { callAppPort: jest.fn(async () => { throw new AppPortNotConnectedError('marketplace-desktop-grants'); }) };
    await expect(new AppPortMarketplaceDesktopGrants(catalog as any).resolveGrants(ctx)).resolves.toEqual([]);
  });

  it('break: приложение упало или ответило не списком строк — прав нет, сбой стол не роняет', async () => {
    const failing = { callAppPort: jest.fn(async () => { throw new Error('таймаут'); }) };
    await expect(new AppPortMarketplaceDesktopGrants(failing as any).resolveGrants(ctx)).resolves.toEqual([]);
    const odd = { callAppPort: jest.fn(async () => ['Order:read:own', 7, null] as unknown) };
    await expect(new AppPortMarketplaceDesktopGrants(odd as any).resolveGrants(ctx)).resolves.toEqual(['Order:read:own']);
    const notList = { callAppPort: jest.fn(async () => ({ grants: [] }) as unknown) };
    await expect(new AppPortMarketplaceDesktopGrants(notList as any).resolveGrants(ctx)).resolves.toEqual([]);
  });

  it('side: приложение обновляется или опоздало — ядро отдаёт последний ответ этому пайщику, стол не пропадает', async () => {
    let answer: () => Promise<unknown> = async () => ['Order:read:own', 'Offer:create'];
    const catalog = { callAppPort: jest.fn(() => answer()) };
    const hook = new AppPortMarketplaceDesktopGrants(catalog as any);
    await hook.resolveGrants(ctx);
    answer = async () => { throw new AppPortNotConnectedError('marketplace-desktop-grants'); };
    await expect(hook.resolveGrants(ctx)).resolves.toEqual(['Order:read:own', 'Offer:create']);
    answer = async () => { throw new Error('timeout of 3000ms exceeded'); };
    await expect(hook.resolveGrants(ctx)).resolves.toEqual(['Order:read:own', 'Offer:create']);
    // Чужой пайщик прошлого ответа не получает.
    await expect(hook.resolveGrants({ ...ctx, username: 'petr' })).resolves.toEqual([]);
  });

  it('happy: права меняет только ответ приложения — новый ответ заменяет запомненный', async () => {
    let answer: () => Promise<unknown> = async () => ['Order:read:own', 'Offer:create'];
    const hook = new AppPortMarketplaceDesktopGrants({ callAppPort: jest.fn(() => answer()) } as any);
    await hook.resolveGrants(ctx);
    answer = async () => ['Order:read:own'];
    await expect(hook.resolveGrants(ctx)).resolves.toEqual(['Order:read:own']);
    answer = async () => { throw new Error('таймаут'); };
    await expect(hook.resolveGrants(ctx)).resolves.toEqual(['Order:read:own']);
  });

  it('side: расширение ещё в монолите — сетевой поставщик прав не регистрируется; после выноса регистрируется', () => {
    const market = LEGACY_EXTENSION_DATA.market as { embedded?: boolean };
    const embedded = market.embedded;
    try {
      const registry = { register: jest.fn() };
      market.embedded = true;
      const packageGrants = { register: jest.fn() };
      new AppHooksRegistrar(new RegistrationDocumentParametersRegistry(), registry, { callAppPort: jest.fn() } as any, packageGrants as any).onModuleInit();
      expect(registry.register).not.toHaveBeenCalled();
      expect(packageGrants.register).not.toHaveBeenCalled();
      market.embedded = false;
      new AppHooksRegistrar(new RegistrationDocumentParametersRegistry(), registry, { callAppPort: jest.fn() } as any, packageGrants as any).onModuleInit();
      expect(registry.register).toHaveBeenCalledWith(expect.any(AppPortMarketplaceDesktopGrants));
      // Тот же хук получает сервис прав пакета: стол рамки берёт права из installed-frontends.
      expect(packageGrants.register).toHaveBeenCalledWith(expect.any(AppPortMarketplaceDesktopGrants));
    } finally {
      market.embedded = embedded;
    }
  });
});
