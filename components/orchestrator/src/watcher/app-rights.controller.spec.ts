/**
 * Адрес прав приложения для ядра (487-37, 487-42): после отписки каталог
 * отказывает узлу в доступе к пакету (403) — это не сбой, адрес отвечает
 * «версии нет», и ядро берёт права из каталога само. Сбой каталога остаётся
 * ошибкой.
 */
import { AppRightsController } from './app-rights.controller';
import { CatalogDeliveryHttpError } from './catalog-delivery-release-metadata.impl';
import type { AppsContractEventStreamPort, ReleaseMetadataPort } from './ports';

const stream: AppsContractEventStreamPort = { subscribe: async () => ({ unsubscribe: () => undefined }) };

function controllerWith(fail?: Error): AppRightsController {
  const metadata = {
    fetchInstallSpec: jest.fn(async () => {
      if (fail) throw fail;
      return { corePorts: { ports: ['mail.send'], chainActions: [] } };
    }),
    latestVersion: jest.fn(async () => {
      if (fail) throw fail;
      return '0.1.8';
    }),
  } as unknown as ReleaseMetadataPort;
  return new AppRightsController(metadata, stream);
}

describe('адрес прав приложения', () => {
  it('happy: доступ к пакету есть — версия и права из манифеста', async () => {
    expect(await controllerWith().rights('voskhod', 'greetings')).toEqual({
      version: '0.1.8',
      ports: ['mail.send'],
      chain_actions: [],
    });
  });

  it('side: подписка отменена — каталог отвечает 403, адрес отдаёт «версии нет» без ошибки', async () => {
    const denied = new CatalogDeliveryHttpError('POST', '/v1/package/@voskhod/greetings/token', 403);
    expect(await controllerWith(denied).rights('voskhod', 'greetings')).toEqual({
      version: null,
      ports: [],
      chain_actions: [],
    });
  });

  it('break: каталог упал (500) — ошибка, а не пустые права', async () => {
    const down = new CatalogDeliveryHttpError('POST', '/v1/package/@voskhod/greetings/token', 500);
    await expect(controllerWith(down).rights('voskhod', 'greetings')).rejects.toThrow(/HTTP 500/);
  });
});
