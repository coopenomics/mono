/**
 * Подпись документа без окна стола (04.12.2026, 487-46, слово владельца).
 *
 * Право рамки `documents.sign` снимает окно подписи только для документов,
 * шаблон которых реестр шаблонов кооператива числит за этим пакетом. Документ
 * ядра или другого приложения, документ без шаблона и пакет без права — окно.
 * Владельца называет реестр, а не заявка пакета (находка Я2 аудита).
 */
import { AppSilentSignService } from '~/extensions/apps-catalog-proxy/application/services/app-silent-sign.service';
import { AppsCatalogInstallScriptController } from '~/extensions/apps-catalog-proxy/application/controllers/install-script.controller';

const PACKAGE = '@voskhod/marketplace';
const HASH = 'A'.repeat(64);
const OFFER = 1102;
const EXIT_STATEMENT = 801;

/** Реестр шаблонов кооператива: оферта — «Стола заказов» (market), заявление о выходе — ядра. */
const OWNERS: Record<number, string> = { [OFFER]: 'market', [EXIT_STATEMENT]: 'core' };

function service(opts: { capabilities?: string[]; registryId?: number | null; owners?: Record<number, string> } = {}) {
  const frameCapabilities = { capabilitiesOf: jest.fn(async () => opts.capabilities ?? ['documents.sign']) };
  const owners = opts.owners ?? OWNERS;
  const declarations = { ownerOf: jest.fn(async (id: number) => owners[id] ?? null) };
  const registryId = opts.registryId === undefined ? OFFER : opts.registryId;
  const documents = { getByHash: jest.fn(async () => (registryId === null ? null : { hash: HASH, meta: { registry_id: registryId } })) };
  return { silent: new AppSilentSignService(frameCapabilities as any, declarations as any, documents as any), declarations, documents };
}

describe('apps.silent-sign: подпись своих документов без окна', () => {
  it('happy: [apps.silent-sign.happy.01] право documents.sign и шаблон пакета — стол подписывает без окна', async () => {
    const { silent, declarations } = service();
    await expect(silent.allowed(PACKAGE, HASH)).resolves.toBe(true);
    expect(declarations.ownerOf).toHaveBeenCalledWith(OFFER);
  });

  it('side: [apps.silent-sign.side.01] права нет — окно; права рамки на карту мало', async () => {
    for (const capabilities of [[], ['maps.yandex']]) {
      const { silent, documents } = service({ capabilities });
      await expect(silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
      expect(documents.getByHash).not.toHaveBeenCalled();
    }
  });

  it('break: [apps.silent-sign.break.01] документ ядра или чужой, документа нет, шаблон никем не объявлен — окно', async () => {
    await expect(service({ registryId: EXIT_STATEMENT }).silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
    await expect(service({ registryId: null }).silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
    await expect(service({ owners: {} }).silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
    await expect(service({ owners: { [OFFER]: 'capital' } }).silent.allowed(PACKAGE, HASH)).resolves.toBe(false);
  });

  it('break: [apps.silent-sign.break.03] пакет не наследник расширения — окно, реестр не спрашивается (находка Я2)', async () => {
    const { silent, declarations, documents } = service();
    await expect(silent.allowed('@voskhod/exampleapp', HASH)).resolves.toBe(false);
    expect(declarations.ownerOf).not.toHaveBeenCalled();
    expect(documents.getByHash).not.toHaveBeenCalled();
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
