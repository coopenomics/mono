/**
 * Сигнал хода установки (04.12.2026): оркестратор сообщает ядру о каждом
 * шаге установки, ядро пересылает столу сигнал ленты — страница приложения
 * показывает «Обновляется до …» без перезахода. Вход — только секрет узла.
 */
import { DomainError } from '@coopenomics/extension-kit';
import { AppInstallProgressController } from '~/extensions/apps-catalog-proxy/application/controllers/app-ports.controller';

async function code(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (e) {
    return e instanceof DomainError ? e.code : String(e);
  }
}

function build(secret: string | undefined = 'node-secret') {
  const config = { get: (k: string) => (k === 'SERVER_SECRET' ? secret : undefined) };
  const live = { installProgressChanged: jest.fn(async () => undefined) };
  return { live, controller: new AppInstallProgressController(config as never, live as never) };
}

describe('сигнал хода установки от оркестратора', () => {
  it('happy: оркестратор с секретом узла — сигнал ленты по пакету', async () => {
    const { controller, live } = build();
    await expect(controller.changed('node-secret', 'voskhod', 'marketplace')).resolves.toEqual({ ok: true });
    expect(live.installProgressChanged).toHaveBeenCalledWith('@voskhod/marketplace');
  });

  it('side: «собака» в адресе пакета необязательна', async () => {
    const { controller, live } = build();
    await controller.changed('node-secret', '@voskhod', 'marketplace');
    expect(live.installProgressChanged).toHaveBeenCalledWith('@voskhod/marketplace');
  });

  it('break: без секрета, с чужим секретом или при незаданном секрете узла — отказ, сигнала нет', async () => {
    const { controller, live } = build();
    expect(await code(() => controller.changed(undefined, 'voskhod', 'marketplace'))).toBe('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
    expect(await code(() => controller.changed('чужой', 'voskhod', 'marketplace'))).toBe('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
    const open = build(undefined);
    expect(await code(() => open.controller.changed('', 'voskhod', 'marketplace'))).toBe('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
    expect(live.installProgressChanged).not.toHaveBeenCalled();
  });
});
