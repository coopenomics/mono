/**
 * Правка карточки пайщика: проверка изменённого адреса сервером (C28-106,
 * слово владельца 07.12.2026).
 *
 * Что здесь защищается. Председатель правит адрес физлица, ИП или организации
 * в карточке. Изменённый адрес сервер проверяет так же, как при регистрации:
 * поставщик адресов установлен и отвечает — адрес без кода из подсказок или с
 * чужим кодом получает отказ ACCOUNT_ADDRESS_NOT_VERIFIED. Прежний адрес без
 * изменений сохранение не держит: адреса, записанные до подсказок, остаются,
 * пока их не правят. Поставщика нет, он не ответил или исчерпал лимит —
 * адрес принимается.
 *
 * Реестр случаев: test-registry/registration.address-lookup.yaml
 */

import { AccountInteractor, sameAddressText, updatedAddress } from '~/application/account/interactors/account.interactor';
import { AddressCheck } from '~/application/address-lookup/address-lookup.registry';
import type { UpdateAccountDomainInterface } from '~/domain/account/interfaces/update-account-input.interface';

const OLD = 'г. Москва, ул. Мира д.1';
const NEW = 'г Москва, пр-кт Мира, д 1';
const NEW_ID = 'cc97f3fe-7218-4669-b94f-81482936fa3f';

function harness(check: AddressCheck | Error, stored: string | null = OLD) {
  const addressLookup = {
    check: jest.fn(async () => {
      if (check instanceof Error) throw check;
      return check;
    }),
  };
  const repo = { findByUsername: jest.fn(async () => (stored === null ? null : { full_address: stored })) };
  const self = {
    addressLookup,
    individualRepository: repo,
    entrepreneurRepository: repo,
    organizationRepository: repo,
    previousAddress: (AccountInteractor.prototype as any).previousAddress,
  };
  const run = (data: UpdateAccountDomainInterface) =>
    (AccountInteractor.prototype as any).assertChangedAddressVerified.call(self, data) as Promise<void>;
  return { run, addressLookup, self };
}

const individual = (full_address: string, address_id?: string): UpdateAccountDomainInterface =>
  ({ username: 'petrov', individual_data: { full_address } as never, ...(address_id ? { address_id } : {}) });

describe('правка карточки — проверка изменённого адреса', () => {
  it('reg.addr.edit.happy.01 адрес не менялся — поставщик не спрашивается', async () => {
    const { run, addressLookup } = harness(AddressCheck.REJECTED);
    await expect(run(individual('  г. МОСКВА,  ул. Мира д.1 '))).resolves.toBeUndefined();
    expect(addressLookup.check).not.toHaveBeenCalled();
  });

  it('reg.addr.edit.happy.02 новый адрес выбран из подсказок — сохранение проходит', async () => {
    const { run, addressLookup } = harness(AddressCheck.VERIFIED);
    await expect(run(individual(NEW, NEW_ID))).resolves.toBeUndefined();
    expect(addressLookup.check).toHaveBeenCalledWith('Russia', NEW, NEW_ID);
  });

  it('reg.addr.edit.side.01 новый адрес введён вручную при работающем поставщике — отказ', async () => {
    const { run } = harness(AddressCheck.REJECTED);
    await expect(run(individual('г Москва, ул Выдуманная, д 9999'))).rejects.toMatchObject({ code: 'ACCOUNT_ADDRESS_NOT_VERIFIED' });
  });

  it('reg.addr.edit.side.02 записи о пайщике нет — адрес проверяется как новый', async () => {
    const { run, addressLookup } = harness(AddressCheck.VERIFIED, null);
    await run(individual(NEW, NEW_ID));
    expect(addressLookup.check).toHaveBeenCalledTimes(1);
  });

  it('reg.addr.edit.side.03 поставщика нет — правка не проверяется', async () => {
    const { run, self } = harness(AddressCheck.REJECTED);
    (self as any).addressLookup = null;
    await expect(run(individual('любой адрес'))).resolves.toBeUndefined();
  });

  it('reg.addr.edit.break.01 сервис адресов недоступен — адрес принимается', async () => {
    const { run } = harness(AddressCheck.UNAVAILABLE);
    await expect(run(individual('г Москва, ул Новая, д 2'))).resolves.toBeUndefined();
  });

  it('reg.addr.edit.happy.03 ИП и организация проверяются по стране карточки', () => {
    expect(updatedAddress({ username: 'u', entrepreneur_data: { full_address: 'Б', country: 'Russia' } as never })).toEqual({ country: 'Russia', address: 'Б' });
    expect(updatedAddress({ username: 'u', organization_data: { full_address: 'В', country: 'Russia' } as never })).toEqual({ country: 'Russia', address: 'В' });
    expect(updatedAddress({ username: 'u' })).toBeNull();
  });

  it('reg.addr.edit.happy.04 сравнение адресов без учёта регистра и пробелов', () => {
    expect(sameAddressText(' г Москва,  д 1 ', 'Г МОСКВА, Д 1')).toBe(true);
    expect(sameAddressText('г Москва, д 1', 'г Москва, д 2')).toBe(false);
  });
});
