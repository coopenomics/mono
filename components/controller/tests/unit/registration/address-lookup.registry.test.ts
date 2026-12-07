/**
 * Подсказки и проверка адреса анкеты (C28-106).
 *
 * Что здесь защищается. Когда поставщик адресов установлен и отвечает, адрес
 * анкеты обязан быть из государственного реестра: без кода, с неизвестным
 * кодом или с текстом, расходящимся с реестром, регистрация получает отказ.
 * Поставщика нет, он не ответил или исчерпал лимит — адрес принимается как
 * введён. Подсказки при сбое отвечают пусто, анкета остаётся со свободным
 * вводом.
 *
 * Реестр случаев: test-registry/registration.address-lookup.yaml
 */

import type { IAddressLookupAppPort, InnerAddressRecord } from '@coopenomics/innercoop';
import { AddressCheck, AddressLookupRegistry } from '~/application/address-lookup/address-lookup.registry';
import { ORGANIZATION_LOOKUP_TIMEOUT_MS } from '~/application/organization-lookup/organization-lookup.registry';
import { registrationAddress } from '~/application/account/interactors/account.interactor';

const ADDRESS: InnerAddressRecord = {
  value: 'г Москва, ул Тверская, д 1',
  id: '0c5b2444-70a0-4932-980c-b4dc0d3f02b5',
};

function remote(overrides: Partial<IAddressLookupAppPort> = {}): IAddressLookupAppPort {
  return {
    countries: jest.fn(async () => ['Russia']),
    suggestAddress: jest.fn(async () => [ADDRESS]),
    // Реестр знает ровно этот адрес с этим кодом; регистр и пробелы сверяет приложение.
    verifyAddress: jest.fn(async (_country: string, value: string, id: string) =>
      id === ADDRESS.id && value.replace(/\s+/g, ' ').toLowerCase() === ADDRESS.value.toLowerCase()),
    ...overrides,
  };
}

function registryWith(source?: IAddressLookupAppPort): AddressLookupRegistry {
  const registry = new AddressLookupRegistry();
  if (source) registry.registerRemote(source);
  return registry;
}

describe('AddressLookupRegistry — проверка адреса при регистрации', () => {
  afterEach(() => jest.useRealTimers());

  it('reg.addr.happy.01 адрес выбран из подсказок и совпадает с реестром — проверен', async () => {
    const check = await registryWith(remote()).check('Russia', ADDRESS.value, ADDRESS.id);
    expect(check).toBe(AddressCheck.VERIFIED);
  });

  it('reg.addr.happy.02 поставщику уходит адрес без краевых пробелов вместе с кодом', async () => {
    const source = remote();
    const check = await registryWith(source).check('Russia', '  Г Москва,  ул Тверская, д 1 ', ADDRESS.id);
    expect(check).toBe(AddressCheck.VERIFIED);
    expect(source.verifyAddress).toHaveBeenCalledWith('Russia', 'Г Москва,  ул Тверская, д 1', ADDRESS.id);
  });

  it('reg.addr.side.01 адрес без кода при работающем поставщике — отказ', async () => {
    expect(await registryWith(remote()).check('Russia', ADDRESS.value, undefined)).toBe(AddressCheck.REJECTED);
    expect(await registryWith(remote()).check('Russia', ADDRESS.value, '')).toBe(AddressCheck.REJECTED);
  });

  it('reg.addr.side.02 код неизвестен реестру — отказ', async () => {
    const check = await registryWith(remote()).check('Russia', ADDRESS.value, 'unknown-id');
    expect(check).toBe(AddressCheck.REJECTED);
  });

  it('reg.addr.side.03 текст адреса подменён после выбора из подсказок — отказ', async () => {
    const check = await registryWith(remote()).check('Russia', 'г Москва, ул Тверская, д 1, кв 999', ADDRESS.id);
    expect(check).toBe(AddressCheck.REJECTED);
  });

  it('reg.addr.side.04 поставщика нет — адрес принимается без проверки', async () => {
    expect(await registryWith().check('Russia', 'любой текст', undefined)).toBe(AddressCheck.UNAVAILABLE);
  });

  it('reg.addr.side.05 поставщик без ключа сервиса (стран нет) — адрес без проверки', async () => {
    const check = await registryWith(remote({ countries: jest.fn(async () => []) })).check('Russia', 'текст', undefined);
    expect(check).toBe(AddressCheck.UNAVAILABLE);
  });

  it('reg.addr.side.06 страна анкеты вне реестра поставщика — адрес без проверки', async () => {
    const check = await registryWith(remote()).check('Kazakhstan', 'текст', undefined);
    expect(check).toBe(AddressCheck.UNAVAILABLE);
  });

  it('reg.addr.break.01 сервис адресов исчерпал лимит или упал — адрес без проверки', async () => {
    const failing = remote({ verifyAddress: jest.fn(async () => Promise.reject(new Error('DaData ответила 403'))) });
    expect(await registryWith(failing).check('Russia', ADDRESS.value, ADDRESS.id)).toBe(AddressCheck.UNAVAILABLE);
  });

  it('reg.addr.break.02 поставщик не ответил вовремя — адрес без проверки', async () => {
    jest.useFakeTimers();
    const silent = remote({ verifyAddress: jest.fn(() => new Promise<boolean>(() => undefined)) });
    const pending = registryWith(silent).check('Russia', ADDRESS.value, ADDRESS.id);
    await jest.advanceTimersByTimeAsync(ORGANIZATION_LOOKUP_TIMEOUT_MS + 1);
    expect(await pending).toBe(AddressCheck.UNAVAILABLE);
  });

  it('reg.addr.break.03 страны не получены (сбой) — адрес без проверки', async () => {
    const failing = remote({ countries: jest.fn(async () => Promise.reject(new Error('нет связи'))) });
    expect(await registryWith(failing).check('Russia', ADDRESS.value, undefined)).toBe(AddressCheck.UNAVAILABLE);
  });
});

describe('AddressLookupRegistry — подсказки', () => {
  it('reg.addr.happy.03 отдаёт подсказки поставщика', async () => {
    const source = remote();
    expect(await registryWith(source).suggest('Russia', ' Москва Тверская ')).toEqual([ADDRESS]);
    expect(source.suggestAddress).toHaveBeenCalledWith('Russia', 'Москва Тверская');
  });

  it('reg.addr.side.07 пустой запрос — подсказок нет, поставщик не спрашивается', async () => {
    const source = remote();
    expect(await registryWith(source).suggest('Russia', '   ')).toEqual([]);
    expect(source.suggestAddress).not.toHaveBeenCalled();
  });

  it('reg.addr.break.04 сбой поставщика — подсказок нет, анкета со свободным вводом', async () => {
    const failing = remote({ suggestAddress: jest.fn(async () => Promise.reject(new Error('лимит'))) });
    expect(await registryWith(failing).suggest('Russia', 'Москва')).toEqual([]);
  });

  it('reg.addr.side.08 записи без кода или текста отбрасываются', async () => {
    const dirty = remote({
      suggestAddress: jest.fn(async () => [ADDRESS, { value: '', id: 'x' }, { value: 'адрес', id: '' }] as InnerAddressRecord[]),
    });
    expect(await registryWith(dirty).suggest('Russia', 'Москва')).toEqual([ADDRESS]);
  });
});

describe('AddressLookupRegistry — адрес с квартирой', () => {
  it('reg.addr.happy.05 адрес с квартирой и кодом дома проверяется целиком у поставщика', async () => {
    const withFlat = `${ADDRESS.value}, кв 5`;
    const source = remote({
      verifyAddress: jest.fn(async (_country: string, value: string, id: string) => id === ADDRESS.id && value === withFlat),
    });
    expect(await registryWith(source).check('Russia', withFlat, ADDRESS.id)).toBe(AddressCheck.VERIFIED);
    expect(source.verifyAddress).toHaveBeenCalledWith('Russia', withFlat, ADDRESS.id);
  });
});

describe('адрес анкеты по типу пайщика', () => {
  it('reg.addr.happy.04 физлицо — Россия, ИП и организация — страна анкеты', () => {
    const base = { email: 'a@b.c', public_key: 'PUB', username: 'u' };
    expect(registrationAddress({ ...base, type: 'individual', individual_data: { full_address: 'А' } as never })).toEqual({ country: 'Russia', address: 'А' });
    expect(registrationAddress({ ...base, type: 'entrepreneur', entrepreneur_data: { full_address: 'Б', country: 'Russia' } as never })).toEqual({ country: 'Russia', address: 'Б' });
    expect(registrationAddress({ ...base, type: 'organization', organization_data: { full_address: 'В', country: 'Russia' } as never })).toEqual({ country: 'Russia', address: 'В' });
    expect(registrationAddress({ ...base, type: 'individual' })).toBeNull();
  });

});
