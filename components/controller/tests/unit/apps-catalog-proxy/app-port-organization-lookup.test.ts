/**
 * Анкета по ИНН у приложения каталога (01.12.2026): ядро спрашивает порт
 * `organization-lookup` через посредника оркестратора. Поставщика нет —
 * пусто (анкета вручную); сбой поставщика — ошибка, её пишет реестр ядра.
 */
import { AppPortOrganizationLookup } from '~/extensions/apps-catalog-proxy/application/services/app-port-organization-lookup';
import { AppPortNotConnectedError } from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';

describe('поиск организации у приложения каталога', () => {
  it('happy: вызов идёт в порт organization-lookup со страной и ИНН', async () => {
    const callAppPort = jest.fn(async (_port: string, method: string) => (method === 'countries' ? ['Russia'] : { short_name: 'ПК' }));
    const lookup = new AppPortOrganizationLookup({ callAppPort } as never);
    expect(await lookup.countries()).toEqual(['Russia']);
    expect(await lookup.findByInn('Russia', '7700000000')).toEqual({ short_name: 'ПК' });
    expect(callAppPort).toHaveBeenLastCalledWith('organization-lookup', 'findByInn', ['Russia', '7700000000']);
  });

  it('side: поставщика нет или он выключен — стран нет, сведений нет, без ошибки', async () => {
    const callAppPort = jest.fn(async () => {
      throw new AppPortNotConnectedError('organization-lookup');
    });
    const lookup = new AppPortOrganizationLookup({ callAppPort } as never);
    expect(await lookup.countries()).toEqual([]);
    expect(await lookup.findEntrepreneurByInn('Russia', '770000000001')).toBeNull();
  });

  it('break: поставщик отказал — ошибка передаётся реестру ядра', async () => {
    const callAppPort = jest.fn(async () => {
      throw new Error('ключ DaData не задан');
    });
    await expect(new AppPortOrganizationLookup({ callAppPort } as never).findByInn('Russia', '1')).rejects.toThrow('ключ DaData не задан');
  });
});
