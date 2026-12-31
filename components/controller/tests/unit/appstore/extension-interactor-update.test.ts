/**
 * Обновление расширения: перезапуск идёт фоном, но его отказ не должен
 * превращаться в unhandledRejection (общий обработчик гасит контроллер).
 */
jest.mock('~/domain/extension/services/extension-lifecycle-domain.service', () => ({
  ExtensionLifecycleDomainService: class {},
}));

import { ExtensionInteractor } from '~/application/appstore/interactors/extension.interactor';

const makeLogger = () =>
  ({
    setContext: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as any);

describe('ExtensionInteractor.updateApp', () => {
  it('отказ фонового перезапуска пишется в журнал и не роняет процесс', async () => {
    const updated = { name: 'reports', enabled: true, config: {} };
    const extensionDomainService = {
      updateApp: jest.fn(async () => updated),
    } as any;
    const appLifecycleService = {
      restartApp: jest.fn(() => Promise.reject(new Error('initialize failed'))),
      terminateApp: jest.fn(async () => undefined),
    } as any;
    const logger = makeLogger();
    const interactor = new ExtensionInteractor(extensionDomainService, appLifecycleService, logger);

    await expect(interactor.updateApp({ name: 'reports', enabled: true, config: {} } as any)).resolves.toBe(updated);
    await new Promise((resolve) => setImmediate(resolve));

    expect(appLifecycleService.restartApp).toHaveBeenCalledWith('reports');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('reports'),
      expect.stringContaining('initialize failed')
    );
  });

  it('выключение дожидается остановки расширения', async () => {
    const updated = { name: 'reports', enabled: false, config: {} };
    const extensionDomainService = {
      updateApp: jest.fn(async () => updated),
    } as any;
    const appLifecycleService = {
      restartApp: jest.fn(),
      terminateApp: jest.fn(async () => undefined),
    } as any;
    const interactor = new ExtensionInteractor(extensionDomainService, appLifecycleService, makeLogger());

    await interactor.updateApp({ name: 'reports', enabled: false, config: {} } as any);

    expect(appLifecycleService.terminateApp).toHaveBeenCalledWith('reports');
    expect(appLifecycleService.restartApp).not.toHaveBeenCalled();
  });
});
