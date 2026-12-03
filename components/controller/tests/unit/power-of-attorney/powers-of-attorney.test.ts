/**
 * Реестр доверенностей кооператива — учёт ядра (решение владельца 03.12.2026,
 * 487-43). Перенесено из теста расширения «Кооперативный участок»: срок,
 * состояние и напоминание считает ядро; доверенности выдают приложения через
 * порт `powersOfAttorney` и меняют только доверенности своих типов.
 *
 * - срок доверенности — год со дня выдачи; за тридцать дней до конца ядро
 *   напоминает о продлении; после конца срока доверенность истекла;
 * - подпись держателя — «на подписи», встречная подпись — «действует»,
 *   отказ — «отклонена»;
 * - истёкшая доверенность закрывает пайщику работу по участку на узле —
 *   Стол заказов не считает его работником пункта выдачи.
 */
import { DomainError } from '@coopenomics/extension-kit';
import {
  KU_PACKAGE,
  daysLeft,
  isoFromRuDate,
  powerOfAttorneyStatus,
  renewalDue,
  ruDate,
  validUntilIso,
} from '~/domain/power-of-attorney/power-of-attorney';
import { PowersOfAttorneyService } from '~/application/power-of-attorney/services/powers-of-attorney.service';
import { MarketplaceKuChairmanService } from '~/extensions/marketplace/application/services/marketplace-ku-chairman.service';

jest.mock('@coopenomics/extension-kit', () => {
  const actual = jest.requireActual('@coopenomics/extension-kit');
  return { ...actual, platformSettings: () => ({ coopname: 'voskhod', frontendUrl: 'https://desk' }) };
});

const HASH = 'A'.repeat(64);

describe('доверенность: срок и состояние', () => {
  // ku.trustee.side.02
  it('срок — год со дня выдачи, последний день — накануне годовщины', () => {
    expect(validUntilIso('2026-11-18', 12)).toBe('2027-11-17');
    expect(validUntilIso('2028-02-29', 12)).toBe('2029-02-28');
  });

  it('встречно подписанная доверенность после конца срока — истёкшая, в последний день — действует', () => {
    expect(powerOfAttorneyStatus({ status: 'active', valid_until: '2027-11-17' }, '2027-11-17')).toBe('active');
    expect(powerOfAttorneyStatus({ status: 'active', valid_until: '2027-11-17' }, '2027-11-18')).toBe('expired');
    expect(powerOfAttorneyStatus({ status: 'pending', valid_until: '2020-01-01' }, '2027-11-18')).toBe('pending');
  });

  it('напоминание о продлении — за тридцать дней до конца срока и позже', () => {
    const row = { status: 'active' as const, valid_until: '2027-11-17', type: 'branch_trustee' as const };
    expect(renewalDue(row, '2027-10-17')).toBe(false);
    expect(renewalDue(row, '2027-10-18')).toBe(true);
    expect(renewalDue({ ...row, status: 'pending' }, '2027-11-10')).toBe(false);
    expect(daysLeft('2027-11-17', '2027-11-17')).toBe(0);
  });

  it('даты в тексте документа — ДД.ММ.ГГГГ', () => {
    expect(ruDate('2027-11-17')).toBe('17.11.2027');
    expect(isoFromRuDate('18.11.2026 13:33')).toBe('2026-11-18');
    expect(isoFromRuDate('мусор')).toBeNull();
  });
});

function makeService(latest: unknown[] = []) {
  const repository = {
    nextNumber: jest.fn(async () => 7),
    insertPending: jest.fn(async () => undefined),
    resolveByDocument: jest.fn(async () => 1),
    resolveBySource: jest.fn(async () => 1),
    list: jest.fn(async () => ({ rows: [], total: 0 })),
    latestActive: jest.fn(async () => latest),
    hasPendingNewer: jest.fn(async () => false),
    markRenewalNotified: jest.fn(async () => undefined),
  } as any;
  const logger = { setContext: jest.fn(), log: jest.fn(), error: jest.fn(), warn: jest.fn() } as any;
  const service = new PowersOfAttorneyService(repository, {} as any, {} as any, {} as any, logger);
  return { service, repository };
}

const REGISTRATION = {
  type: 'branch_trustee' as const,
  braname: 'romashka',
  subject_title: 'РОМАШКА',
  holder: 'ivanov',
  document: {
    hash: HASH,
    meta: JSON.stringify({ poa_number: '7', protocol_number: '12', protocol_date: '18.11.2026', valid_until: '17.11.2027' }),
  } as any,
  signed_at: '2026-11-18T10:00:00.000Z',
};

describe('порт powersOfAttorney: доверенности приложений', () => {
  // ku.trustee.side.04
  it('подпись держателя записывает доверенность «на подписи» с реквизитами из документа и пакетом-источником', async () => {
    const { service, repository } = makeService();
    expect(await service.register(KU_PACKAGE, 'voskhod', REGISTRATION)).toBe(7);
    expect(repository.insertPending).toHaveBeenCalledWith(
      expect.objectContaining({
        coopname: 'voskhod',
        number: 7,
        type: 'branch_trustee',
        registry_id: 329,
        source: KU_PACKAGE,
        subject_title: 'РОМАШКА',
        holder: 'ivanov',
        protocol_number: '12',
        issued_at: '2026-11-18',
        valid_until: '2027-11-17',
      })
    );
  });

  it('встречная подпись делает доверенность действующей, отказ — отклонённой; меняются только типы пакета', async () => {
    const { service, repository } = makeService();
    await service.resolve(KU_PACKAGE, { by: 'document', hash: HASH, status: 'active', countersigned: {} as any, at: '2026-11-18T11:00:00.000Z' });
    expect(repository.resolveByDocument).toHaveBeenCalledWith(['branch_trustee', 'branch_trusted'], HASH, 'active', {}, expect.any(Date));
    await service.resolve(KU_PACKAGE, { by: 'source', hash: HASH, status: 'declined', at: '2026-11-18T11:00:00.000Z' });
    expect(repository.resolveBySource).toHaveBeenCalledWith(['branch_trustee', 'branch_trusted'], HASH, 'declined', null, expect.any(Date));
  });

  it('пакет без своих типов доверенностей получает отказ; чужой тип — отказ; кривой вход — отказ', async () => {
    const { service, repository } = makeService();
    await expect(service.nextNumber('@voskhod/other', 'voskhod')).rejects.toMatchObject({ code: 'POWER_OF_ATTORNEY_ISSUER_UNKNOWN' });
    await expect(service.register(KU_PACKAGE, 'voskhod', { ...REGISTRATION, type: 'general' as any })).rejects.toMatchObject({
      code: 'POWER_OF_ATTORNEY_TYPE_NOT_ALLOWED',
    });
    await expect(service.register(KU_PACKAGE, 'voskhod', { ...REGISTRATION, holder: 'Ivanov!' })).rejects.toBeInstanceOf(DomainError);
    await expect(service.register(KU_PACKAGE, 'voskhod', { ...REGISTRATION, document: { hash: 'xyz' } as any })).rejects.toMatchObject({
      code: 'POWER_OF_ATTORNEY_DOCUMENT_INVALID',
    });
    await expect(service.resolve(KU_PACKAGE, { by: 'document', hash: HASH, status: 'expired' as any, at: '' })).rejects.toMatchObject({
      code: 'POWER_OF_ATTORNEY_RESOLUTION_INVALID',
    });
    expect(repository.insertPending).not.toHaveBeenCalled();
  });

  it('список приложения — только типы пакета; чужой тип в отборе даёт пустой ответ', async () => {
    const { service, repository } = makeService();
    expect(await service.list(KU_PACKAGE, 'voskhod', { type: 'general' as any })).toEqual({ rows: [], total: 0 });
    await service.list(KU_PACKAGE, 'voskhod', { holder: 'ivanov' }, 1000);
    expect(repository.list).toHaveBeenCalledWith(
      expect.objectContaining({ coopname: 'voskhod', holder: 'ivanov', types: ['branch_trustee', 'branch_trusted'] }),
      200,
      0
    );
  });
});

describe('Стол заказов: истёкшая доверенность закрывает пункт выдачи', () => {
  const branches = [{ braname: 'romashka', trustee: 'ivanov', trusted: ['sidorov'] }];
  const branchPort = { getBranches: jest.fn(async () => branches) } as any;

  // ku.trustee.side.05
  it('реестр ядра называет истёкшие доверенности по последней действующей', async () => {
    const { service } = makeService([
      { braname: 'romashka', holder: 'ivanov', type: 'branch_trustee', valid_until: '2026-01-01' },
      { braname: 'romashka', holder: 'sidorov', type: 'branch_trusted', valid_until: '2999-01-01' },
    ]);
    expect(await service.listLapsedAuthorities('voskhod')).toEqual([
      { braname: 'romashka', username: 'ivanov', type: 'branch_trustee', valid_until: '2026-01-01' },
    ]);
  });

  it('председатель участка с истёкшей доверенностью — не работник участка', async () => {
    const port = { listLapsedAuthorities: jest.fn(async () => [{ braname: 'romashka', username: 'ivanov', type: 'branch_trustee', valid_until: '2026-01-01' }]) };
    const service = new MarketplaceKuChairmanService(branchPort, port as any);
    expect(await service.isKuChairman('voskhod', 'ivanov')).toBe(false);
    expect(await service.listChairedBranames('voskhod', 'ivanov')).toEqual([]);
    expect(await service.listOperatorsOfBranch('voskhod', 'romashka')).toEqual(['sidorov']);
    // формальный председатель участка остаётся прежним
    expect(await service.getTrusteeOfBranch('voskhod', 'romashka')).toBe('ivanov');
  });

  it('без реестра доверенностей и при его сбое — полномочия по составу участка', async () => {
    const service = new MarketplaceKuChairmanService(branchPort);
    expect(await service.isKuChairman('voskhod', 'ivanov')).toBe(true);
    const failing = { listLapsedAuthorities: jest.fn(async () => Promise.reject(new Error('база недоступна'))) };
    const tolerant = new MarketplaceKuChairmanService(branchPort, failing as any);
    expect(await tolerant.isMemberOfBranch('voskhod', 'romashka', 'sidorov')).toBe(true);
  });
});
