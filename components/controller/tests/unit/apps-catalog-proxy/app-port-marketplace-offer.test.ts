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

describe('хук оферты Стола заказов через приложение', () => {
  it('happy: ядро зовёт порт приложения marketplace-offer с кооперативом и пайщиком', async () => {
    const catalog = { callAppPort: jest.fn(async () => null) };
    await new AppPortMarketplaceOffer(catalog).generateMarketplaceOfferParameters('voskhod', 'ivan');
    expect(MARKETPLACE_OFFER_APP_PORT_NAME).toBe('marketplace-offer');
    expect(catalog.callAppPort).toHaveBeenCalledWith('marketplace-offer', 'generateMarketplaceOfferParameters', ['voskhod', 'ivan']);
  });

  it('side: приложения нет или оно выключено — параметры не готовятся, вступление продолжается без ошибки', async () => {
    const catalog = { callAppPort: jest.fn(async () => { throw new AppPortNotConnectedError('marketplace-offer'); }) };
    await expect(new AppPortMarketplaceOffer(catalog).generateMarketplaceOfferParameters('voskhod', 'ivan')).resolves.toBeUndefined();
  });

  it('break: приложение ответило ошибкой — отказ передаётся потоку вступления', async () => {
    const catalog = { callAppPort: jest.fn(async () => { throw new Error('поставщик упал'); }) };
    await expect(new AppPortMarketplaceOffer(catalog).generateMarketplaceOfferParameters('voskhod', 'ivan')).rejects.toThrow('поставщик упал');
  });

  it('side: сетевой хук лежит в слоте после запуска модуля; расширение в монолите заменяет его своим', () => {
    const registry = new RegistrationDocumentParametersRegistry();
    new AppHooksRegistrar(registry, { callAppPort: jest.fn() } as any).onModuleInit();
    expect(registry.marketplaceParameters()).toBeInstanceOf(AppPortMarketplaceOffer);
    const own = { generateMarketplaceOfferParameters: jest.fn(async () => undefined) };
    registry.registerMarketplaceHook(own);
    expect(registry.marketplaceParameters()).toBe(own);
  });
});
