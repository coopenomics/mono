/**
 * Операция с аккаунта пайщика по запросу приложения — команда моста
 * `transact` (решение владельца 02.12.2026, 487-49). Ядро пропускает только
 * действия перечня и пишет пайщику, с чем он соглашается; ключи owner и active
 * не меняются никогда.
 */
import { DomainError, configurePlatformSettings } from '@coopenomics/extension-kit';
import { MemberTransactService } from '~/extensions/apps-catalog-proxy/application/services/member-transact.service';

configurePlatformSettings({ coopname: 'voskhod', blockchain: {} } as any);

const PKG = '@voskhod/autoboard';
const ME = 'ivanov';
const auth = [{ actor: ME, permission: 'active' }];
const updateauth = { account: 'eosio', name: 'updateauth', authorization: auth, data: { account: ME, permission: 'robot', parent: 'active', auth: { threshold: 1, keys: [{ key: 'PUB_K1_x', weight: 1 }], accounts: [], waits: [] } } };
const linkauth = (type: string) => ({ account: 'eosio', name: 'linkauth', authorization: auth, data: { account: ME, code: 'soviet', type, requirement: 'robot' } });
const automate = (over: Record<string, unknown> = {}) => ({
  account: 'soviet',
  name: 'automate',
  authorization: auth,
  data: { coopname: 'voskhod', board_id: 1, member: ME, permission_name: 'robot', vote_types: ['joincoop'], follow_rules: [], authorize_types: [], limit: '0.0000 RUB', expires_at: '1970-01-01T00:00:00', ...over },
});

function service(ports: string[] = ['memberTransact']) {
  return new MemberTransactService({ byPackage: jest.fn(async () => ({ ports })) } as any);
}

async function code(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (e) {
    return e instanceof DomainError ? (e as DomainError & { code: string }).code : String(e);
  }
}

describe('операция с аккаунта пайщика из приложения', () => {
  it('happy: поручение роботу — дополнительный ключ, голоса, поручение; каждое следствие отдельной строкой без имён контрактов', async () => {
    const { lines } = await service().describe(PKG, ME, 'Робот совета', [updateauth, linkauth('votefor'), linkauth('voteagainst'), automate()]);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('«robot»');
    expect(lines[0]).toContain('Робот совета');
    expect(lines[1]).toContain('«за»');
    expect(lines[2]).toContain('«против»');
    expect(lines[3]).toContain('Приём пайщика в кооператив');
    expect(lines.join(' ')).not.toMatch(/eosio|soviet::|updateauth|linkauth/);
  });

  it('side: отмена поручения — снятие голосов, удаление ключа и записи реестра', async () => {
    const actions = [
      { account: 'soviet', name: 'disautomate', authorization: auth, data: { coopname: 'voskhod', board_id: 1, member: ME } },
      { account: 'eosio', name: 'unlinkauth', authorization: auth, data: { account: ME, code: 'soviet', type: 'votefor' } },
      { account: 'eosio', name: 'deleteauth', authorization: auth, data: { account: ME, permission: 'robot' } },
    ];
    expect((await service().describe(PKG, ME, 'Робот совета', actions)).lines).toHaveLength(3);
  });

  it('break: председатель не выдал порт memberTransact — отказ NOT_GRANTED', async () => {
    expect(await code(() => service(['chain']).describe(PKG, ME, 'Робот', [automate()]))).toBe('APPS_CATALOG_PROXY_MEMBER_TRANSACT_NOT_GRANTED');
  });

  it('break: ключи owner и active пайщика не меняются ни одним действием', async () => {
    const cases = [
      { ...updateauth, data: { ...updateauth.data, permission: 'active', parent: 'owner' } },
      { ...updateauth, data: { ...updateauth.data, permission: 'owner' } },
      { account: 'eosio', name: 'deleteauth', authorization: auth, data: { account: ME, permission: 'active' } },
      { ...linkauth('votefor'), data: { ...linkauth('votefor').data, requirement: 'active' } },
    ];
    for (const action of cases) {
      expect(await code(() => service().describe(PKG, ME, 'Робот', [action]))).toBe('APPS_CATALOG_PROXY_MEMBER_TRANSACT_ACTION_REFUSED');
    }
  });

  it('break: действие за другого пайщика или не разрешением active — отказ', async () => {
    const cases = [
      { ...automate(), authorization: [{ actor: 'petrov', permission: 'active' }] },
      { ...automate(), authorization: [{ actor: ME, permission: 'owner' }] },
      { ...automate(), authorization: [...auth, { actor: 'voskhod', permission: 'active' }] },
      automate({ member: 'petrov' }),
      { ...updateauth, data: { ...updateauth.data, account: 'petrov' } },
    ];
    for (const action of cases) {
      expect(await code(() => service().describe(PKG, ME, 'Робот', [action]))).toBe('APPS_CATALOG_PROXY_MEMBER_TRANSACT_ACTION_REFUSED');
    }
  });

  it('break: действие вне перечня, ключ с чужими правами, голос чужого контракта, поручение с пределом или сроком — отказ', async () => {
    const cases = [
      { account: 'eosio.token', name: 'transfer', authorization: auth, data: { from: ME, to: 'x', quantity: '1.0000 RUB', memo: '' } },
      { ...updateauth, data: { ...updateauth.data, auth: { ...updateauth.data.auth, accounts: [{ permission: { actor: 'x', permission: 'active' }, weight: 1 }] } } },
      { ...linkauth('votefor'), data: { ...linkauth('votefor').data, code: 'eosio.token', type: 'transfer' } },
      linkauth('authorize'),
      automate({ limit: '100.0000 RUB' }),
      automate({ expires_at: '2030-01-01T00:00:00' }),
      automate({ vote_types: ['nosuchtype'] }),
      automate({ coopname: 'other' }),
      automate({ vote_types: [], follow_rules: [], authorize_types: [] }),
    ];
    for (const action of cases) {
      expect(await code(() => service().describe(PKG, ME, 'Робот', [action]))).toBe('APPS_CATALOG_PROXY_MEMBER_TRANSACT_ACTION_REFUSED');
    }
  });

  it('happy: поручение одобрений председателя (approve_types) описывается человеческим списком', async () => {
    const { lines } = await service().describe(PKG, ME, 'Робот совета', [
      automate({ vote_types: [], approve_types: ['regcontrib', 'createappndx'] }),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('одобрения председателя');
    expect(lines[0]).toContain('Договор УХД');
    expect(lines[0]).toContain('Допуск к проекту');
  });

  it('side: только approve_types без vote_types/authorize_types — допустимо', async () => {
    const { lines } = await service().describe(PKG, ME, 'Робот совета', [
      automate({ vote_types: [], follow_rules: [], authorize_types: [], approve_types: ['createappndx'] }),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Допуск к проекту');
  });

  it('break: неизвестный тип одобрения в approve_types — отказ', async () => {
    expect(
      await code(() =>
        service().describe(PKG, ME, 'Робот', [automate({ vote_types: [], approve_types: ['nosuchapproval'] })]),
      ),
    ).toBe('APPS_CATALOG_PROXY_MEMBER_TRANSACT_ACTION_REFUSED');
  });

  it('break: нет действий или их больше 20 — отказ EMPTY', async () => {
    expect(await code(() => service().describe(PKG, ME, 'Робот', []))).toBe('APPS_CATALOG_PROXY_MEMBER_TRANSACT_EMPTY');
    expect(await code(() => service().describe(PKG, ME, 'Робот', Array.from({ length: 21 }, () => automate())))).toBe('APPS_CATALOG_PROXY_MEMBER_TRANSACT_EMPTY');
    expect(await code(() => service().describe(PKG, ME, 'Робот', 'не массив'))).toBe('APPS_CATALOG_PROXY_MEMBER_TRANSACT_EMPTY');
  });
});
