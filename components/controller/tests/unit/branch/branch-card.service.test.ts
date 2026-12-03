/**
 * Карточка кооперативного участка по запросу приложения «Кооперативный
 * участок» (порт `branchCard.create`, решение владельца 03.12.2026, 487-43).
 *
 * Ядро сверяет участок и председателя с цепью и собирает карточку из
 * реквизитов кооператива; повтор события карточку не перезаписывает; порт
 * открыт только пакету-владельцу участков.
 */
import { BranchCardService } from '~/application/branch/services/branch-card.service';

const COOPERATIVE = { username: 'voskhod', short_name: 'ПК «ВОСХОД»', email: 'coop@example.org', phone: '+70000000000' };

function makeService(opts: { chainTrustee?: string | null; existing?: boolean } = {}) {
  const organizationRepository = {
    findByUsername: jest.fn(async (username: string) => {
      if (username === 'voskhod') return COOPERATIVE;
      return opts.existing ? { username } : null;
    }),
    create: jest.fn(async () => undefined),
  } as any;
  const individualRepository = { findByUsername: jest.fn(async () => ({ username: 'ivanov', first_name: 'Иван', last_name: 'Иванов', middle_name: 'Иванович' })) } as any;
  const paymentMethodRepository = {
    get: jest.fn(async () => ({ data: { account_number: '40703810000000000001' } })),
    save: jest.fn(async () => undefined),
  } as any;
  const branchBlockchainPort = {
    getBranch: jest.fn(async () => (opts.chainTrustee === null ? null : { braname: 'romashka', trustee: opts.chainTrustee ?? 'ivanov' })),
  } as any;
  const service = new BranchCardService(organizationRepository, individualRepository, paymentMethodRepository, branchBlockchainPort);
  return { service, organizationRepository, paymentMethodRepository };
}

const INPUT = { braname: 'romashka', chairman: 'ivanov', branch_name: 'Ромашка', address: 'г. Красногорск', email: '', phone: '+71111111111' };

describe('карточка участка по запросу приложения', () => {
  it('ядро собирает карточку из реквизитов кооператива, имени и контактов из решения собрания', async () => {
    const { service, organizationRepository, paymentMethodRepository } = makeService();
    expect(await service.create('@voskhod/ku', 'voskhod', INPUT)).toBe(true);
    const card = organizationRepository.create.mock.calls[0][0];
    expect(card).toMatchObject({ username: 'romashka', fact_address: 'г. Красногорск', phone: '+71111111111', email: 'coop@example.org' });
    expect(card.short_name).toContain('Ромашка');
    expect(card.represented_by).toMatchObject({ last_name: 'Иванов' });
    expect(paymentMethodRepository.save).toHaveBeenCalledWith(expect.objectContaining({ username: 'romashka', method_type: 'bank_transfer' }));
  });

  it('повтор события карточку не перезаписывает', async () => {
    const { service, organizationRepository } = makeService({ existing: true });
    expect(await service.create('@voskhod/ku', 'voskhod', INPUT)).toBe(false);
    expect(organizationRepository.create).not.toHaveBeenCalled();
  });

  it('чужой пакет, участок вне цепи, другой председатель в цепи, кривой вход — отказ без записи', async () => {
    const cases: Array<[ReturnType<typeof makeService>, string, typeof INPUT, string]> = [
      [makeService(), '@voskhod/other', INPUT, 'BRANCH_CARD_PACKAGE_NOT_ALLOWED'],
      [makeService({ chainTrustee: null }), '@voskhod/ku', INPUT, 'BRANCH_CARD_BRANCH_NOT_IN_CHAIN'],
      [makeService({ chainTrustee: 'petrov' }), '@voskhod/ku', INPUT, 'BRANCH_CARD_CHAIRMAN_MISMATCH'],
      [makeService(), '@voskhod/ku', { ...INPUT, braname: 'Romashka!' }, 'BRANCH_CARD_INPUT_INVALID'],
      [makeService(), '@voskhod/ku', { ...INPUT, based_on_date: '2026-11-18' } as typeof INPUT, 'BRANCH_CARD_INPUT_INVALID'],
    ];
    for (const [{ service, organizationRepository }, packageId, input, code] of cases) {
      await expect(service.create(packageId, 'voskhod', input)).rejects.toMatchObject({ code });
      expect(organizationRepository.create).not.toHaveBeenCalled();
    }
  });
});
