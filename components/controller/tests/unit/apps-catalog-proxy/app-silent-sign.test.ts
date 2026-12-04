/**
 * Подпись документа без окна стола (04.12.2026, 487-46, слово владельца).
 *
 * Право рамки `documents.sign` снимает окно подписи только для документов,
 * которые пакет сам объявил в реестре документов кооператива. Документ ядра
 * или другого приложения, документ без шаблона и пакет без права — окно.
 */
import { AppSilentSignService } from '~/extensions/apps-catalog-proxy/application/services/app-silent-sign.service';
import { AppsCatalogInstallScriptController } from '~/extensions/apps-catalog-proxy/application/controllers/install-script.controller';

const PACKAGE = '@voskhod/marketplace';
const HASH = 'A'.repeat(64);
const OFFER = 1102;
const EXIT_STATEMENT = 801;

const declared = {
  onboardingSteps: [],
  documents: [{ registry_id: OFFER, order: 1, kind: 'agreement', approval: 'required', title: 'Оферта' }],
  agreements: [],
  programs: [],
  chainTables: [],
};

function service(opts: { capabilities?: string[]; registryId?: number | null; registries?: unknown } = {}) {
  const frameCapabilities = { capabilitiesOf: jest.fn(async () => opts.capabilities ?? ['documents.sign']) };
  const grants = { findOne: jest.fn(async () => ({ packageId: PACKAGE, registries: opts.registries === undefined ? declared : opts.registries })) };
  const registryId = opts.registryId === undefined ? OFFER : opts.registryId;
  const documents = { getByHash: jest.fn(async () => (registryId === null ? null : { hash: HASH, meta: { registry_id: registryId } })) };
  return { silent: new AppSilentSignService(frameCapabilities as any, grants as any, documents as any), grants, documents };
}

describe('apps.silent-sign: подпись своих документов без окна', () => {
  it('happy: [apps.silent-sign.happy.01] право documents.sign и шаблон пакета — стол подписывает без окна', async () => {
    const { silent, grants } = service();
    await expect(silent.allowed(PACKAGE, HASH)).resolves.toBe(true);
    expect(grants.findOne).toHaveBeenCalledWith({ packageId: PACKAGE });
  });

  it('side: [apps.silent-sign.side.01] права нет — окно; права рамки на карту мало', async () => {
    for (const capabilities of [[], ['maps.yandex']]) {
      const { silent, documents } = service({ capabilities });
      await expect(silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
      expect(documents.getByHash).not.toHaveBeenCalled();
    }
  });

  it('break: [apps.silent-sign.break.01] документ ядра или чужой, документа нет, объявления нет — окно', async () => {
    await expect(service({ registryId: EXIT_STATEMENT }).silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
    await expect(service({ registryId: null }).silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
    await expect(service({ registries: null }).silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
    await expect(service({ registries: { documents: 'мусор' } }).silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
  });

  it('break: ядро отклоняет кривой хэш и имя пакета, политику не спрашивает', async () => {
    const silentSign = { allowed: jest.fn(async () => true) };
    const ctrl = new AppsCatalogInstallScriptController(
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, silentSign as any,
    );
    await expect(ctrl.appDocumentSilentSign('xyz', 'voskhod', 'marketplace')).rejects.toThrow();
    await expect(ctrl.appDocumentSilentSign(HASH, '../voskhod', 'marketplace')).rejects.toThrow();
    expect(silentSign.allowed).not.toHaveBeenCalled();
    await expect(ctrl.appDocumentSilentSign(HASH.toLowerCase(), 'voskhod', 'marketplace')).resolves.toEqual({ allowed: true });
    expect(silentSign.allowed).toHaveBeenCalledWith(PACKAGE, HASH);
  });
});
