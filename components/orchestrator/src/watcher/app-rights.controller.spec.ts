/**
 * Адрес прав приложения для ядра (487-37, 487-42): после отписки каталог
 * отказывает узлу в доступе к пакету (403) — это не сбой, адрес отвечает
 * «версии нет», и ядро берёт права из каталога само. Сбой каталога остаётся
 * ошибкой.
 */
import { AppRightsController } from './app-rights.controller';
import { CatalogDeliveryHttpError } from './catalog-delivery-release-metadata.impl';
import type { AppsContractEventStreamPort, ReleaseMetadataPort } from './ports';
import { InstallProgressService } from '../orchestrator/install-progress';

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

// «Обновить сейчас» (04.12.2026): стол видит «узел сверяет версию» сразу после нажатия.
describe('сверка версии по просьбе ядра', () => {
  const metadata = {} as ReleaseMetadataPort;

  it('happy: поток с опросом — отметка «сверяет» в ходе установки и сигнал потоку', () => {
    const progress = new InstallProgressService();
    const rechecked: string[] = [];
    const withRecheck: AppsContractEventStreamPort = { ...stream, recheck: (id) => rechecked.push(id) };
    expect(new AppRightsController(metadata, withRecheck, progress).recheck('voskhod', 'marketplace')).toEqual({ ok: true });
    expect(rechecked).toEqual(['@voskhod/marketplace']);
    expect(progress.snapshot().installing).toEqual([expect.objectContaining({ packageId: '@voskhod/marketplace', phase: 'check' })]);
  });

  it('break: узел без опроса каталога — отметки нет: сверять некому, стол не ждёт без конца', () => {
    const progress = new InstallProgressService();
    new AppRightsController(metadata, stream, progress).recheck('voskhod', 'marketplace');
    expect(progress.snapshot().installing).toEqual([]);
  });
});
