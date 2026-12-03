/**
 * Порты ядра «Карты кооператора» (03.12.2026, 487-41): ключ заверения
 * кооператива и анкета пайщика. Ключ не покидает ядро — ядро само
 * подписывает документ сети карт после сверки вида, кооператива и сети;
 * анкету получает только пакет «Карты».
 */
jest.mock('@coopenomics/extension-kit', () => ({
  ...jest.requireActual('@coopenomics/extension-kit'),
  platformSettings: () => ({ coopname: 'voskhod' }),
}));

import { DomainError } from '@coopenomics/extension-kit';
import { InnerAccountType } from '@coopenomics/innercoop';
import { CoopCredentialRemote } from '~/extensions/apps-catalog-proxy/application/services/coop-credential.remote';
import { MemberIdentityRemote } from '~/extensions/apps-catalog-proxy/application/services/member-identity.remote';

const CARD = '@voskhod/cardcoop';
const OTHER = '@voskhod/chatcoop';
const CHAIN_ID = 'f0'.repeat(32);

function credentialHarness() {
  const credential = {
    getChainId: jest.fn(async () => CHAIN_ID),
    getTrustChain: jest.fn(async () => [{ issuer: 'ano' }]),
    getPermissionKey: jest.fn(async (): Promise<string | null> => null),
    signWithCertKey: jest.fn(async () => 'SIG_K1_test'),
  };
  const chain = { initialize: jest.fn(), transact: jest.fn(async () => ({})) };
  const vault = { getWif: jest.fn(async (): Promise<string | null> => '5Kwif') };
  const remote = new CoopCredentialRemote(credential as any, chain as any, vault as any);
  return { remote, credential, chain, vault };
}

async function code(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (e) {
    return e instanceof DomainError ? (e as DomainError & { code: string }).code : String(e);
  }
}

const membership = (over: Record<string, unknown> = {}) => ({
  type: 'membership',
  coopname: 'voskhod',
  card_id: 'card-1',
  member_since: '2026-01-01',
  issued_at: '2026-12-03T00:00:00Z',
  chain_id: CHAIN_ID,
  ...over,
});

describe('порт ядра «Ключ заверения кооператива»', () => {
  it('happy: документ сети карт подписан ядром по каноническому образу, вместе с цепочкой признания', async () => {
    const h = credentialHarness();
    const out = (await h.remote.call(CARD, 'signDocument', [membership()])) as any;
    expect(out.signature).toBe('SIG_K1_test');
    expect(out.chain).toEqual([{ issuer: 'ano' }]);
    const signed = Buffer.from((h.credential.signWithCertKey.mock.calls[0] as unknown as [Uint8Array])[0]).toString('utf8');
    // RFC 8785: ключи по алфавиту, без пробелов.
    expect(signed.startsWith('{"card_id":"card-1","chain_id":')).toBe(true);
  });

  it('break: пакет вне перечня подписантов подписи не получает — даже с согласием председателя', async () => {
    const h = credentialHarness();
    expect(await code(() => h.remote.call(OTHER, 'signDocument', [membership()]))).toBe('APPS_CATALOG_PROXY_COOP_CREDENTIAL_NOT_SIGNER');
    expect(h.credential.signWithCertKey).not.toHaveBeenCalled();
  });

  it('break: документ чужого вида, чужого кооператива или другой сети ядро не подписывает', async () => {
    const h = credentialHarness();
    for (const doc of [membership({ type: 'coopid_credential' }), membership({ coopname: 'chest' }), membership({ chain_id: 'aa'.repeat(32) }), 'строка', null]) {
      expect(await code(() => h.remote.call(CARD, 'signDocument', [doc]))).toBe('APPS_CATALOG_PROXY_COOP_CREDENTIAL_INVALID');
    }
    expect(h.credential.signWithCertKey).not.toHaveBeenCalled();
  });

  it('side: ключ разрешения читается только по допустимым именам аккаунта и разрешения', async () => {
    const h = credentialHarness();
    await h.remote.call(CARD, 'getPermissionKey', ['ano', 'cardcoop']);
    expect(h.credential.getPermissionKey).toHaveBeenCalledWith('ano', 'cardcoop');
    expect(await code(() => h.remote.call(CARD, 'getPermissionKey', ['ANO; drop', 'cardcoop']))).toBe('APPS_CATALOG_PROXY_COOP_CREDENTIAL_INVALID');
  });

  it('break: публикация ключа уведомлений — адрес сети только https, иначе ни запроса, ни транзакции', async () => {
    const h = credentialHarness();
    expect(await code(() => h.remote.call(CARD, 'publishNetworkWebhookKey', ['http://evil.example']))).toBe('APPS_CATALOG_PROXY_COOP_CREDENTIAL_INVALID');
    expect(await code(() => h.remote.call(CARD, 'publishNetworkWebhookKey', ['http://10.0.0.1']))).toBe('APPS_CATALOG_PROXY_COOP_CREDENTIAL_INVALID');
    expect(h.chain.transact).not.toHaveBeenCalled();
  });
});

describe('порт ядра «Ключ заверения»: публикация ключа уведомлений сети (перенесено из расширения cardcoop)', () => {
  // Один и тот же ключ в двух написаниях: цепь отдаёт EOS…, сеть — PUB_K1_….
  const NETWORK_KEY = 'PUB_K1_8AmBWMxDSrMfdqJTZRwXujKJca3DMUxGaNrrj5LFTZF6pHnSNo';
  const NETWORK_KEY_LEGACY = 'EOS8AmBWMxDSrMfdqJTZRwXujKJca3DMUxGaNrrj5LFTZF6sYVJRj';
  const OTHER_KEY = 'PUB_K1_7ND3npXaNAcQ4RuxVjWoFAEZnjCKj8fYkjybMuZgkJVqMgWszg';
  let fetchMock: jest.Mock;

  function publishHarness(opts: { onChain?: string | null; wif?: string | null } = {}) {
    const h = credentialHarness();
    h.credential.getPermissionKey.mockImplementation(async () => opts.onChain ?? null);
    h.vault.getWif.mockImplementation(async () => (opts.wif === undefined ? '5Kwif' : opts.wif));
    return h;
  }
  const network = (status = 200, body: unknown = { publicKey: NETWORK_KEY }) => {
    fetchMock = jest.fn(async () => ({ ok: status < 400, status, json: async () => body }));
    (globalThis as any).fetch = fetchMock;
  };

  it('happy: ключ сети расходится с цепью — ядро публикует его разрешением cardcoop у ano', async () => {
    network();
    const h = publishHarness({ onChain: OTHER_KEY });
    await expect(h.remote.call(CARD, 'publishNetworkWebhookKey', ['https://card.coop'])).resolves.toEqual({ published: true });
    const action = (h.chain.transact.mock.calls[0] as any[])[0];
    expect(action.name).toBe('updateauth');
    expect(action.authorization).toEqual([{ actor: 'ano', permission: 'active' }]);
    expect(action.data).toMatchObject({ account: 'ano', permission: 'cardcoop', parent: 'active' });
    expect(action.data.auth.keys).toEqual([{ key: NETWORK_KEY, weight: 1 }]);
    expect(h.chain.initialize).toHaveBeenCalledWith('voskhod', '5Kwif');
    expect(fetchMock.mock.calls[0][0]).toBe('https://card.coop/v1/webhooks/public-key');
  });

  it('side: http допустим по однословному имени службы стенда (подставная сеть Blackbox stub:8090)', async () => {
    network();
    const h = publishHarness({ onChain: OTHER_KEY });
    await expect(h.remote.call(CARD, 'publishNetworkWebhookKey', ['http://stub:8090'])).resolves.toEqual({ published: true });
    expect(fetchMock.mock.calls[0][0]).toBe('http://stub:8090/v1/webhooks/public-key');
  });

  it('side: тот же ключ в другом написании — ничего не переписывается', async () => {
    network();
    const h = publishHarness({ onChain: NETWORK_KEY_LEGACY });
    await expect(h.remote.call(CARD, 'publishNetworkWebhookKey', ['https://card.coop'])).resolves.toEqual({ published: false });
    expect(h.chain.transact).not.toHaveBeenCalled();
  });

  it('side: сеть не ответила или у ядра нет ключа оператора — публикации нет, отказа тоже', async () => {
    network(503, {});
    const silent = publishHarness();
    await expect(silent.remote.call(CARD, 'publishNetworkWebhookKey', ['https://card.coop'])).resolves.toEqual({ published: false });
    network();
    const noWif = publishHarness({ wif: null });
    await expect(noWif.remote.call(CARD, 'publishNetworkWebhookKey', ['https://card.coop'])).resolves.toEqual({ published: false });
    expect(silent.chain.transact).not.toHaveBeenCalled();
    expect(noWif.chain.transact).not.toHaveBeenCalled();
  });
});

describe('порт ядра «Анкета пайщика»', () => {
  function identityHarness(type: InnerAccountType | null = InnerAccountType.individual) {
    const accounts = { getAccount: jest.fn(async () => ({ private_account: type ? { type, entrepreneur_data: { inn: '1' } } : null })) };
    const individuals = { findByUsername: jest.fn(async () => ({ first_name: 'Иван', passport: { number: '1' } })) };
    const organizations = { findByUsername: jest.fn(async () => ({ short_name: 'ПК' })) };
    return { remote: new MemberIdentityRemote(accounts as any, individuals as any, organizations as any), individuals };
  }

  it('happy: пакет «Карты» получает анкету физлица целиком с видом субъекта', async () => {
    const h = identityHarness();
    await expect(h.remote.call(CARD, 'get', ['ant'])).resolves.toEqual({ kind: InnerAccountType.individual, card: { first_name: 'Иван', passport: { number: '1' } } });
  });

  it('side: у пайщика нет анкеты — ответ null, без ошибки', async () => {
    await expect(identityHarness(null).remote.call(CARD, 'get', ['ant'])).resolves.toBeNull();
  });

  it('break: чужой пакет анкету не получает; неверное имя пайщика отклоняется', async () => {
    const h = identityHarness();
    expect(await code(() => h.remote.call(OTHER, 'get', ['ant']))).toBe('APPS_CATALOG_PROXY_IDENTITY_NOT_READER');
    expect(await code(() => h.remote.call(CARD, 'get', ['Иван']))).toBe('APPS_CATALOG_PROXY_IDENTITY_INVALID');
    expect(h.individuals.findByUsername).not.toHaveBeenCalled();
  });
});
