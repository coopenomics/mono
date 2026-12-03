/**
 * Наследники снятых расширений ядра устанавливаются сами (03.12.2026, 487-43):
 * расширение было включено у кооператива — узел подписывается на наследника
 * и принимает его права без председателя, один раз.
 */
import { LegacyHeirsService } from '../../../src/extensions/apps-catalog-proxy/application/services/legacy-heirs.service';
import { LEGACY_EXTENSION_DATA } from '../../../src/extensions/apps-catalog-proxy/application/services/legacy-data.catalog';

const KU = '@voskhod/ku';

function build({
  enabled = { trustee: true } as Record<string, boolean>,
  known = [] as string[],
  install = jest.fn(async (_packageId: string) => true),
} = {}) {
  const extensions = {
    findByName: jest.fn(async (name: string) => (name in enabled ? { name, enabled: enabled[name] } : null)),
  };
  const state = { get: jest.fn(async (packageId: string) => (known.includes(packageId) ? { packageId } : null)) };
  const apps = { installWithoutChairman: install };
  const service = new LegacyHeirsService(extensions as any, state as any, apps as any);
  return { service, install };
}

describe('LegacyHeirsService.installPending', () => {
  it('happy: «Кооперативный участок» включён в ядре — наследник @voskhod/ku устанавливается без председателя', async () => {
    const { service, install } = build();
    await expect(service.installPending()).resolves.toEqual([]);
    expect(install).toHaveBeenCalledWith(KU);
  });

  it('happy: наследник каждого снятого расширения — первый пакет перечня данных', async () => {
    const enabled = Object.fromEntries(Object.keys(LEGACY_EXTENSION_DATA).map((name) => [name, true]));
    const { service, install } = build({ enabled });
    await service.installPending();
    expect(install.mock.calls.map(([p]) => p).sort()).toEqual(
      Object.values(LEGACY_EXTENSION_DATA).filter((d) => !d.embedded).map((d) => d.heirs[0]).sort(),
    );
  });

  it('side: расширение выключено или не установлено — наследник не устанавливается', async () => {
    const off = build({ enabled: { trustee: false } });
    await off.service.installPending();
    expect(off.install).not.toHaveBeenCalled();
    const none = build({ enabled: {} });
    await none.service.installPending();
    expect(none.install).not.toHaveBeenCalled();
  });

  it('side: наследник уже был на узле (председатель снял его) — повторно не устанавливается', async () => {
    const { service, install } = build({ known: [KU] });
    await expect(service.installPending()).resolves.toEqual([]);
    expect(install).not.toHaveBeenCalled();
  });

  it('break: провайдер отказал или недоступен — наследник в списке на повтор', async () => {
    const { service } = build({ install: jest.fn(async (_packageId: string) => false) });
    await expect(service.installPending()).resolves.toEqual([KU]);
  });

  it('break: установка бросила исключение — обход не падает, наследник в списке на повтор', async () => {
    const { service } = build({ install: jest.fn(async (_packageId: string): Promise<boolean> => { throw new Error('сеть'); }) });
    await expect(service.installPending()).resolves.toEqual([KU]);
  });
  it('side: расширение ещё живёт в монолите — наследник сам не ставится, двух копий у кооператива нет', async () => {
    // «Стол заказов» снят из ядра (487-46); признак проверяется на нём же,
    // выставленным на время случая.
    const market = LEGACY_EXTENSION_DATA.market as { embedded?: boolean };
    market.embedded = true;
    try {
      const { service, install } = build({ enabled: { market: true } });
      await expect(service.installPending()).resolves.toEqual([]);
      expect(install).not.toHaveBeenCalled();
    } finally {
      delete market.embedded;
    }
  });

  it('happy: «Стол заказов» снят из ядра — у кооператива с расширением наследник @voskhod/marketplace ставится сам', async () => {
    const { service, install } = build({ enabled: { market: true } });
    await service.installPending();
    expect(LEGACY_EXTENSION_DATA.market.embedded).toBeUndefined();
    expect(install).toHaveBeenCalledWith('@voskhod/marketplace');
  });
});
