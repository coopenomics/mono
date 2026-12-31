import { PrivateKey } from '@wharfkit/antelope';
import { edgeKeyOf, IntercoopError, IntercoopErrorCode } from '@coopenomics/intercoop';
import { IntercoopAuthGuard } from '~/application/intercoop/guards/intercoop-auth.guard';
import {
  extractIntercoopPermissionKeys,
  signIntercoopRequestHeaders,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import type { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';
import type {
  IntercoopReplayStore,
  PermissionKeyCache,
} from '~/infrastructure/intercoop/redis/intercoop-redis.stores';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';

const CHAIN_A = 'a'.repeat(64);
const COOP_A = 'coopalpha';

// Детерминированные тестовые ключи (только для юнит-тестов, не боевые)
const WIF_INTERCOOP = '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3';
const WIF_ACTIVE = '5J1F7GHadZG3sCCKHCwg8Jvys9xUbFsjLnGec4H125Ny1V9nR6V';
const WIF_ROTATED = '5J4G2E1o8wX6o7S8c9n8h2b7v6c5x4z3a2s1d4f5g6h7j8k9l0m';
const PUB_INTERCOOP = PrivateKey.fromString(WIF_INTERCOOP).toPublic().toString();
const PUB_ACTIVE = PrivateKey.fromString(WIF_ACTIVE).toPublic().toString();

function createFreshWif(): { wif: string; pub: string; legacyPub: string } {
  const priv = PrivateKey.generate('K1');
  return {
    wif: priv.toWif(),
    pub: priv.toPublic().toString(),
    legacyPub: priv.toPublic().toLegacyString(),
  };
}

describe('IntercoopAuthGuard (FR9, NFR9)', () => {
  let keyStore: Map<string, string[]>;
  let replaySet: Set<string>;
  let multiChainClient: jest.Mocked<Pick<MultiChainReadClient, 'getRegisteredRpcUrl' | 'registerRpcUrl' | 'getAccount' | 'getInfo'>>;
  let keyCache: jest.Mocked<Pick<PermissionKeyCache, 'get' | 'set' | 'invalidate'>>;
  let replayStore: jest.Mocked<Pick<IntercoopReplayStore, 'claim'>>;
  let linkRepo: jest.Mocked<Pick<IntercoopLinkRepository, 'findByPeer'>>;
  let guard: IntercoopAuthGuard;

  beforeEach(() => {
    keyStore = new Map();
    replaySet = new Set();

    multiChainClient = {
      getRegisteredRpcUrl: jest.fn().mockReturnValue('https://rpc.peer.example'),
      registerRpcUrl: jest.fn(),
      getAccount: jest.fn().mockResolvedValue({
        account_name: COOP_A,
        permissions: [
          { perm_name: 'intercoop', parent: 'active', required_auth: { threshold: 1, keys: [{ key: PUB_INTERCOOP, weight: 1 }] } },
          { perm_name: 'active', parent: 'owner', required_auth: { threshold: 1, keys: [{ key: PUB_ACTIVE, weight: 1 }] } },
        ],
      }),
      getInfo: jest.fn().mockResolvedValue({
        chain_id: CHAIN_A,
        head_block_num: 100,
        last_irreversible_block_num: 90,
        head_block_time: new Date().toISOString(),
      }),
    };

    keyCache = {
      get: jest.fn(async (chainId, coop) => keyStore.get(`${chainId}:${coop}`) ?? null),
      set: jest.fn(async (chainId, coop, keys) => {
        keyStore.set(`${chainId}:${coop}`, [...keys]);
      }),
      invalidate: jest.fn(async (chainId, coop) => {
        keyStore.delete(`${chainId}:${coop}`);
      }),
    };

    replayStore = {
      claim: jest.fn(async (chainId, coop, ts, bodyHash) => {
        const key = `${chainId}:${coop}:${ts}:${bodyHash}`;
        if (replaySet.has(key)) return false;
        replaySet.add(key);
        return true;
      }),
    };

    linkRepo = {
      findByPeer: jest.fn().mockResolvedValue(null),
    };

    guard = new IntercoopAuthGuard(
      multiChainClient as unknown as MultiChainReadClient,
      keyCache as unknown as PermissionKeyCache,
      replayStore as unknown as IntercoopReplayStore,
      linkRepo as unknown as IntercoopLinkRepository,
    );
  });

  function buildSignedRequest(options?: {
    wif?: string;
    method?: string;
    url?: string;
    body?: Record<string, unknown>;
    timestamp?: string;
    tamperRawBody?: string;
  }) {
    const method = options?.method ?? 'POST';
    const url = options?.url ?? '/intercoop/link/pause';
    const body = options?.body ?? { edge_key: edgeKeyOf(CHAIN_A, COOP_A) };
    const rawBodyStr = JSON.stringify(body);
    const timestamp = options?.timestamp ?? new Date().toISOString();
    const headers = signIntercoopRequestHeaders({
      coop: COOP_A,
      chainId: CHAIN_A,
      method,
      pathWithQuery: url,
      rawBody: rawBodyStr,
      wif: options?.wif ?? WIF_INTERCOOP,
      timestamp,
    });
    return {
      method,
      originalUrl: url,
      url,
      headers: {
        'x-coop': headers['X-Coop'],
        'x-chain': headers['X-Chain'],
        'x-timestamp': headers['X-Timestamp'],
        'x-signature': headers['X-Signature'],
      },
      body,
      rawBody: Buffer.from(options?.tamperRawBody ?? rawBodyStr, 'utf-8'),
    };
  }

  it('принимает валидно подписанный запрос разрешением intercoop и кэширует ключи', async () => {
    const req = buildSignedRequest();
    const peer = await guard.authenticateRequest(req);

    expect(peer.chain_id).toBe(CHAIN_A);
    expect(peer.account).toBe(COOP_A);
    expect(peer.edge_key).toBe(edgeKeyOf(CHAIN_A, COOP_A));
    expect(peer.public_key).toBe(PUB_INTERCOOP);
    expect(multiChainClient.getAccount).toHaveBeenCalledTimes(1);
    expect(keyCache.set).toHaveBeenCalledTimes(1);

    // Повторный новый запрос берёт ключи из кэша без RPC
    const req2 = buildSignedRequest({ timestamp: new Date(Date.now() + 1000).toISOString() });
    await guard.authenticateRequest(req2);
    expect(multiChainClient.getAccount).toHaveBeenCalledTimes(1);
  });

  it('использует fallback на разрешение active (включая legacy EOS-формат ключа), если intercoop отсутствует', async () => {
    const generated = createFreshWif();
    multiChainClient.getAccount.mockResolvedValueOnce({
      account_name: COOP_A,
      permissions: [
        {
          perm_name: 'active',
          parent: 'owner',
          required_auth: { threshold: 1, keys: [{ key: generated.legacyPub, weight: 1 }] },
        },
      ],
    });

    const req = buildSignedRequest({ wif: generated.wif });
    const peer = await guard.authenticateRequest(req);
    expect(peer.public_key).toBe(generated.pub);
  });

  it('отклоняет запрос за пределами окна ±300 с (INTERCOOP_SIGNATURE_EXPIRED)', async () => {
    const nowMs = Date.now();
    const expiredTs = new Date(nowMs - 301_000).toISOString();
    const futureTs = new Date(nowMs + 301_000).toISOString();

    await expect(guard.authenticateRequest(buildSignedRequest({ timestamp: expiredTs }), nowMs)).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_SIGNATURE_EXPIRED,
      httpStatus: 401,
    });

    await expect(guard.authenticateRequest(buildSignedRequest({ timestamp: futureTs }), nowMs)).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_SIGNATURE_EXPIRED,
      httpStatus: 401,
    });
  });

  it('отклоняет повтор того же подписанного запроса (INTERCOOP_REPLAY_DETECTED)', async () => {
    const req = buildSignedRequest();
    await guard.authenticateRequest(req);

    await expect(guard.authenticateRequest(req)).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_REPLAY_DETECTED,
      httpStatus: 401,
    });
  });

  it('выполняет одно принудительное обновление ключей при ротации и пропускает новый ключ', async () => {
    // 1. В кэше лежит старый ключ PUB_INTERCOOP
    keyStore.set(`${CHAIN_A}:${COOP_A}`, [PUB_INTERCOOP]);

    // 2. Кооператив-партнёр сменил ключ в цепи на новый
    const rotated = createFreshWif();
    multiChainClient.getAccount.mockResolvedValueOnce({
      account_name: COOP_A,
      permissions: [
        {
          perm_name: 'intercoop',
          parent: 'active',
          required_auth: { threshold: 1, keys: [{ key: rotated.pub, weight: 1 }] },
        },
      ],
    });

    const req = buildSignedRequest({ wif: rotated.wif });
    const peer = await guard.authenticateRequest(req);

    expect(peer.public_key).toBe(rotated.pub);
    expect(multiChainClient.getAccount).toHaveBeenCalledTimes(1);
    expect(keyStore.get(`${CHAIN_A}:${COOP_A}`)).toEqual([rotated.pub]);
  });

  it('отклоняет поддельное тело запроса (INTERCOOP_INVALID_SIGNATURE) без засорения replay-кэша', async () => {
    const req = buildSignedRequest({ tamperRawBody: '{"tampered":true}' });
    await expect(guard.authenticateRequest(req)).rejects.toBeInstanceOf(IntercoopError);
    await expect(guard.authenticateRequest(req)).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      httpStatus: 401,
    });
    expect(replayStore.claim).not.toHaveBeenCalled();
  });

  it('отклоняет запрос без обязательных заголовков (INTERCOOP_INVALID_SIGNATURE)', async () => {
    await expect(
      guard.authenticateRequest({
        method: 'POST',
        originalUrl: '/intercoop/link/pause',
        url: '/intercoop/link/pause',
        headers: {},
        body: {},
      }),
    ).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      httpStatus: 401,
    });
  });

  it('extractIntercoopPermissionKeys отдаёт приоритет intercoop над active', () => {
    const keys = extractIntercoopPermissionKeys({
      permissions: [
        { perm_name: 'active', required_auth: { keys: [{ key: PUB_ACTIVE }] } },
        { perm_name: 'intercoop', required_auth: { keys: [{ key: PUB_INTERCOOP }] } },
      ],
    });
    expect(keys).toEqual([PUB_INTERCOOP]);
    expect(WIF_ROTATED.length).toBeGreaterThan(0);
  });

  it('не принимает одну подпись ключа с весом ниже порога разрешения intercoop', () => {
    const first = createFreshWif();
    const second = createFreshWif();
    const keys = extractIntercoopPermissionKeys({
      permissions: [
        { perm_name: 'active', required_auth: { threshold: 1, keys: [{ key: PUB_ACTIVE, weight: 1 }] } },
        {
          perm_name: 'intercoop',
          required_auth: {
            threshold: 2,
            keys: [
              { key: first.pub, weight: 1 },
              { key: second.pub, weight: 1 },
            ],
          },
        },
      ],
    });
    expect(keys).toEqual([]);
  });

  it('для известного ребра без сохранённого RPC не доверяет адресу из тела запроса', async () => {
    const rotated = createFreshWif();
    keyStore.set(`${CHAIN_A}:${COOP_A}`, [PUB_INTERCOOP]);
    linkRepo.findByPeer.mockResolvedValue({
      edge_key: edgeKeyOf(CHAIN_A, COOP_A),
      peer_rpc_url: null,
    } as never);
    multiChainClient.getRegisteredRpcUrl.mockReturnValue(null);

    const req = buildSignedRequest({
      wif: rotated.wif,
      body: {
        edge_key: edgeKeyOf(CHAIN_A, COOP_A),
        public_rpc_url: 'https://attacker.example',
      },
    });
    await expect(guard.authenticateRequest(req)).rejects.toBeInstanceOf(IntercoopError);
    expect(multiChainClient.getAccount).toHaveBeenCalledWith(CHAIN_A, COOP_A, undefined);
    expect(multiChainClient.getInfo).not.toHaveBeenCalled();
  });

  it('не даёт ложного срабатывания replay для двух разных GET-маршрутов в ту же миллисекунду', async () => {
    const ts = new Date().toISOString();
    const buildGet = (url: string) => {
      const headers = signIntercoopRequestHeaders({
        coop: COOP_A,
        chainId: CHAIN_A,
        method: 'GET',
        pathWithQuery: url,
        rawBody: '',
        wif: WIF_INTERCOOP,
        timestamp: ts,
      });
      return {
        method: 'GET',
        originalUrl: url,
        url,
        headers: {
          'x-coop': headers['X-Coop'],
          'x-chain': headers['X-Chain'],
          'x-timestamp': headers['X-Timestamp'],
          'x-signature': headers['X-Signature'],
        },
      };
    };

    await expect(guard.authenticateRequest(buildGet('/intercoop/changes?since=0'))).resolves.toMatchObject({
      account: COOP_A,
    });
    await expect(guard.authenticateRequest(buildGet('/intercoop/snapshot?apps=marketplace'))).resolves.toMatchObject({
      account: COOP_A,
    });
  });

  it('расширяет TTL replay-ключа при опережающей метке времени внутри +window', async () => {
    const nowMs = Date.now();
    const futureTs = new Date(nowMs + 290_000).toISOString();
    const req = buildSignedRequest({ timestamp: futureTs });

    await guard.authenticateRequest(req, nowMs);
    expect(replayStore.claim).toHaveBeenCalledWith(
      CHAIN_A,
      COOP_A,
      futureTs,
      expect.any(String),
      expect.any(Number),
    );
    const passedTtl = replayStore.claim.mock.calls[0][4] as number;
    expect(passedTtl).toBeGreaterThanOrEqual(650);
  });

  it('игнорирует public_rpc_url из тела на не-propose маршрутах и принимает на POST /intercoop/link/propose', async () => {
    multiChainClient.getRegisteredRpcUrl.mockReturnValue(null);
    linkRepo.findByPeer.mockResolvedValue(null);

    const nonPropose = buildSignedRequest({
      url: '/intercoop/link/accept',
      body: { edge_key: edgeKeyOf(CHAIN_A, COOP_A), public_rpc_url: 'https://rpc.new-peer.example' },
    });
    await guard.authenticateRequest(nonPropose);
    expect(multiChainClient.getInfo).not.toHaveBeenCalled();
    expect(multiChainClient.getAccount).toHaveBeenCalledWith(CHAIN_A, COOP_A, undefined);

    keyStore.clear();
    multiChainClient.getAccount.mockClear();
    const propose = buildSignedRequest({
      url: '/intercoop/link/propose',
      body: { public_rpc_url: 'https://rpc.new-peer.example' },
      timestamp: new Date(Date.now() + 2000).toISOString(),
    });
    await guard.authenticateRequest(propose);
    expect(multiChainClient.getInfo).toHaveBeenCalledWith(CHAIN_A, 'https://rpc.new-peer.example');
    expect(multiChainClient.getAccount).toHaveBeenCalledWith(CHAIN_A, COOP_A, 'https://rpc.new-peer.example');
  });
});
