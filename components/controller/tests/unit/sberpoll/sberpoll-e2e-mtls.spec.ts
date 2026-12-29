import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { GatewayNotificationHandler } from '../../../src/application/gateway/handlers/gateway-notification.handler';
import { GatewayInteractor } from '../../../src/application/gateway/interactors/gateway.interactor';
import { PaymentStatusEnum } from '../../../src/domain/gateway/enums/payment-status.enum';
import { PaymentDirectionEnum, PaymentTypeEnum } from '../../../src/domain/gateway/enums/payment-type.enum';
import type { PaymentDomainInterface } from '../../../src/domain/gateway/interfaces/payment-domain.interface';
import {
  SberEnvironment,
  SberStatementDirection,
  SberpollResolveUnmatchedAction,
  SberpollUnmatchedReasonCode,
  SberpollUnmatchedStatus,
} from '../../../src/extensions/sberpoll/domain/enums/sberpoll.enums';
import { SberAuthService } from '../../../src/extensions/sberpoll/infrastructure/sber/sber-auth.service';
import { SberMtlsHttpClient } from '../../../src/extensions/sberpoll/infrastructure/sber/sber-mtls-http.client';
import {
  SberStatementClient,
  type SberStatementPageV2,
  type SberStatementTransactionV2,
} from '../../../src/extensions/sberpoll/infrastructure/sber/sber-statement.client';
import { SberStatementPollerService } from '../../../src/extensions/sberpoll/application/services/sber-statement-poller.service';
import config from '../../../src/config/config';
import { decrypt, encrypt } from '../../../src/utils/aes';

interface EphemeralMtlsPki {
  tmpDir: string;
  caPem: Buffer;
  serverKey: Buffer;
  serverCert: Buffer;
  validClientP12: Buffer;
  untrustedClientP12: Buffer;
  passphrase: string;
}

function runOpenssl(args: string[]): void {
  execFileSync('openssl', args, { stdio: 'pipe' });
}

function createEphemeralMtlsPki(passphrase: string): EphemeralMtlsPki {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sberpoll-e2e-mtls-'));
  const caKey = path.join(tmpDir, 'ca.key');
  const caCert = path.join(tmpDir, 'ca.crt');
  const srvKey = path.join(tmpDir, 'server.key');
  const srvCsr = path.join(tmpDir, 'server.csr');
  const srvCert = path.join(tmpDir, 'server.crt');
  const srvExt = path.join(tmpDir, 'server.ext');
  const cliKey = path.join(tmpDir, 'client.key');
  const cliCsr = path.join(tmpDir, 'client.csr');
  const cliCert = path.join(tmpDir, 'client.crt');
  const cliP12 = path.join(tmpDir, 'client.p12');
  const badKey = path.join(tmpDir, 'bad.key');
  const badCert = path.join(tmpDir, 'bad.crt');
  const badP12 = path.join(tmpDir, 'bad.p12');

  // 1. Тестовый корневой УЦ
  runOpenssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', caKey, '-out', caCert, '-days', '30', '-subj', '/CN=SberTestRootCA']);

  // 2. Серверный сертификат для 127.0.0.1 / localhost
  fs.writeFileSync(srvExt, 'subjectAltName=IP:127.0.0.1,DNS:localhost\nextendedKeyUsage=serverAuth\n');
  runOpenssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', srvKey, '-out', srvCsr, '-subj', '/CN=127.0.0.1']);
  runOpenssl(['x509', '-req', '-in', srvCsr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-out', srvCert, '-days', '30', '-extfile', srvExt]);

  // 3. Доверенный клиентский сертификат и контейнер .p12
  runOpenssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', cliKey, '-out', cliCsr, '-subj', '/CN=coop-sber-client']);
  runOpenssl(['x509', '-req', '-in', cliCsr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-out', cliCert, '-days', '30']);
  runOpenssl(['pkcs12', '-export', '-out', cliP12, '-inkey', cliKey, '-in', cliCert, '-certfile', caCert, '-passout', `pass:${passphrase}`]);

  // 4. Недоверенный самоподписанный .p12 (не подписан тестовым УЦ)
  runOpenssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', badKey, '-out', badCert, '-days', '30', '-subj', '/CN=untrusted-client']);
  runOpenssl(['pkcs12', '-export', '-out', badP12, '-inkey', badKey, '-in', badCert, '-passout', `pass:${passphrase}`]);

  return {
    tmpDir,
    caPem: fs.readFileSync(caCert),
    serverKey: fs.readFileSync(srvKey),
    serverCert: fs.readFileSync(srvCert),
    validClientP12: fs.readFileSync(cliP12),
    untrustedClientP12: fs.readFileSync(badP12),
    passphrase,
  };
}

class LoopbackSberMtlsHttpClient extends SberMtlsHttpClient {
  constructor(
    logger: any,
    private readonly baseUrl: string,
    private readonly testCaPem: Buffer
  ) {
    super(logger);
  }

  protected override resolveBaseUrl(): string {
    return this.baseUrl;
  }

  protected override getMinRequestIntervalMs(): number {
    return 0;
  }

  override getTrustedCaBundle(): Buffer {
    return this.testCaPem;
  }
}

interface SberSimulatorState {
  activeAccessToken: string;
  activeRefreshToken: string;
  tokenIssueCount: number;
  refreshCount: number;
  statementRequests: Array<{ path: string; statementDate: string | null; page: number }>;
  pagesByDate: Map<string, SberStatementTransactionV2[][]>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

function writeJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function handleOAuthTokenRequest(body: string, state: SberSimulatorState, res: ServerResponse): void {
  const params = new URLSearchParams(body);
  const grantType = params.get('grant_type');
  if (params.get('client_id') !== 'coop-client-e2e' || params.get('client_secret') !== 'coop-secret-e2e') {
    writeJson(res, 401, { error: 'invalid_client', error_description: 'Client auth failed' });
    return;
  }
  if (grantType === 'authorization_code' && params.get('code') === 'auth-code-e2e') {
    state.tokenIssueCount += 1;
    state.activeAccessToken = `opaque-access-tok-${state.tokenIssueCount}`;
    state.activeRefreshToken = `opaque-refresh-tok-${state.tokenIssueCount}`;
    writeJson(res, 200, {
      access_token: state.activeAccessToken,
      refresh_token: state.activeRefreshToken,
      expires_in: 3600,
      token_type: 'Bearer',
      scope: 'openid GET_STATEMENT_ACCOUNT',
    });
    return;
  }
  if (grantType === 'refresh_token' && params.get('refresh_token') === state.activeRefreshToken) {
    state.refreshCount += 1;
    state.tokenIssueCount += 1;
    state.activeAccessToken = `opaque-access-tok-${state.tokenIssueCount}`;
    state.activeRefreshToken = `opaque-refresh-tok-${state.tokenIssueCount}`;
    writeJson(res, 200, {
      access_token: state.activeAccessToken,
      refresh_token: state.activeRefreshToken,
      expires_in: 3600,
      token_type: 'Bearer',
      scope: 'openid GET_STATEMENT_ACCOUNT',
    });
    return;
  }
  writeJson(res, 400, { error: 'invalid_grant' });
}

function handleStatementRequest(url: URL, authHeader: string | undefined, state: SberSimulatorState, res: ServerResponse): void {
  if (authHeader !== `Bearer ${state.activeAccessToken}`) {
    writeJson(res, 401, { error: 'invalid_token', message: 'Access token expired' });
    return;
  }
  const statementDate = url.searchParams.get('statementDate');
  const page = Number(url.searchParams.get('page') || '1');
  state.statementRequests.push({ path: url.pathname, statementDate, page });

  const pages = (statementDate ? state.pagesByDate.get(statementDate) : undefined) ?? [[]];
  const txs = pages[page - 1] ?? [];
  const hasNext = page < pages.length;
  const payload: SberStatementPageV2 = {
    transactions: txs,
    lastModifyDate: `${statementDate ?? '2026-12-29'}T12:00:00`,
    _links: hasNext
      ? [{ rel: 'next', href: `${url.pathname}?statementDate=${statementDate}&page=${page + 1}` }]
      : [],
  };
  writeJson(res, 200, payload);
}

async function startLocalMtlsSberServer(pki: EphemeralMtlsPki): Promise<{
  server: https.Server;
  baseUrl: string;
  state: SberSimulatorState;
}> {
  const state: SberSimulatorState = {
    activeAccessToken: '',
    activeRefreshToken: '',
    tokenIssueCount: 0,
    refreshCount: 0,
    statementRequests: [],
    pagesByDate: new Map(),
  };

  const server = https.createServer(
    {
      key: pki.serverKey,
      cert: pki.serverCert,
      ca: pki.caPem,
      requestCert: true,
      rejectUnauthorized: true,
    },
    async (req, res) => {
      const url = new URL(req.url ?? '/', 'https://127.0.0.1');
      if (req.method === 'POST' && url.pathname === '/ic/sso/api/v2/oauth/token') {
        const body = await readBody(req);
        handleOAuthTokenRequest(body, state, res);
        return;
      }
      if (
        req.method === 'GET' &&
        (url.pathname === '/fintech/api/v2/statement/transactions' ||
          url.pathname === '/fintech/api/v2/statement/increment')
      ) {
        handleStatementRequest(url, req.headers.authorization, state, res);
        return;
      }
      writeJson(res, 404, { error: 'not_found' });
    }
  );

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as AddressInfo;
  return { server, baseUrl: `https://127.0.0.1:${address.port}`, state };
}

function createInMemoryHarness(baseUrl: string, caPem: Buffer) {
  let credsRow: Record<string, any> | null = null;
  let syncStateRow: Record<string, any> | null = null;
  const unmatchedRows: Array<Record<string, any>> = [];
  const notices = new Set<string>();
  const paymentsMap = new Map<string, PaymentDomainInterface>();
  const subscribers = new Map<string, Array<(msg: any) => Promise<void>>>();

  const walletBalances = new Map<string, number>([['ant', 75392]]);
  const councilDecisions: Array<{ id: number; type: string; username: string }> = [];

  const logger = {
    setContext: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    log: jest.fn(),
    debug: jest.fn(),
  };

  const credStore = {
    findOne: async () => credsRow,
    save: async (patch: Record<string, any>) => {
      credsRow = { ...(credsRow ?? { id: 'cred-1' }), ...patch };
      return credsRow;
    },
  };

  const repository = {
    findCredentials: async () => credsRow,
    withAuthLock: async (_coopname: string, work: (store: typeof credStore) => Promise<any>) => work(credStore),
    tryWithPollLock: async (_acc: string, work: () => Promise<any>) => ({ acquired: true as const, result: await work() }),
    findSyncState: async () => syncStateRow,
    saveSyncState: async (state: Record<string, any>) => {
      syncStateRow = { ...(syncStateRow ?? {}), ...state };
      return syncStateRow;
    },
    insertUnmatchedIfAbsent: async (row: Record<string, any>) => {
      if (unmatchedRows.some((r) => r.operation_id === row.operation_id)) return false;
      unmatchedRows.push({ ...row, id: `unm-${unmatchedRows.length + 1}`, status: SberpollUnmatchedStatus.OPEN });
      return true;
    },
    findUnmatchedById: async (id: string) => unmatchedRows.find((r) => r.id === id) ?? null,
    findUnmatchedByOperationId: async (opId: string) => unmatchedRows.find((r) => r.operation_id === opId) ?? null,
    withUnmatchedLock: async (_id: string, work: () => Promise<any>) => work(),
    updateUnmatchedIfOpen: async (id: string, patch: Record<string, any>) => {
      const idx = unmatchedRows.findIndex((r) => r.id === id && r.status === SberpollUnmatchedStatus.OPEN);
      if (idx < 0) return null;
      unmatchedRows[idx] = { ...unmatchedRows[idx], ...patch };
      return unmatchedRows[idx];
    },
    reopenUnmatched: async (id: string) => {
      const idx = unmatchedRows.findIndex((r) => r.id === id);
      if (idx >= 0) unmatchedRows[idx] = { ...unmatchedRows[idx], status: SberpollUnmatchedStatus.OPEN };
    },
  };

  const cipher = {
    encrypt: (plain: string) => encrypt(plain),
    decrypt: (ct: string) => decrypt(ct),
  };

  const httpClient = new LoopbackSberMtlsHttpClient(logger, baseUrl, caPem);
  const authService = new SberAuthService(repository as any, httpClient, cipher as any, logger as any);
  const statementClient = new SberStatementClient(authService, httpClient);

  const paymentRepository = {
    findById: async (id: string) => paymentsMap.get(id) ?? null,
    findByHash: async (hash: string) =>
      Array.from(paymentsMap.values()).find((p) => p.hash === hash) ?? null,
    list: async (filters: Record<string, any>) => {
      const items = Array.from(paymentsMap.values()).filter((p) => {
        if (filters.direction && p.direction !== filters.direction) return false;
        if (filters.status && p.status !== filters.status) return false;
        if (filters.secret && p.secret !== filters.secret) return false;
        return true;
      });
      return { items, totalCount: items.length, totalPages: 1, currentPage: 1 };
    },
    update: async (id: string, patch: Partial<PaymentDomainInterface>) => {
      const cur = paymentsMap.get(id);
      if (!cur) return null;
      const next = { ...cur, ...patch };
      paymentsMap.set(id, next);
      return next;
    },
  };

  const noticeLog = {
    find: async (criteria: any) => {
      const objId = criteria?.data?.object?.id;
      return objId && notices.has(objId) ? { provider: 'sberpoll', data: { object: { id: objId } } } : null;
    },
    record: async (notice: any) => {
      const objId = notice?.data?.object?.id;
      if (objId) notices.add(objId);
      return notice;
    },
  };

  const redisPort = {
    subscribe: (channel: string, handler: (msg: any) => Promise<void>) => {
      const list = subscribers.get(channel) ?? [];
      list.push(handler);
      subscribers.set(channel, list);
    },
  };

  const messageChannel = {
    publish: async (channel: string, payload: any) => {
      const list = subscribers.get(channel) ?? [];
      for (const handler of list) {
        await handler(payload);
      }
    },
  };

  const gatewayBlockchainPort = {
    completeIncome: jest.fn(async (data: { username: string; quantity: string }) => {
      const num = parseFloat(data.quantity);
      walletBalances.set(data.username, (walletBalances.get(data.username) ?? 0) + num);
    }),
  };

  const accountDomainPort = {
    registerBlockchainAccount: jest.fn(async (username: string) => {
      councilDecisions.push({ id: councilDecisions.length + 1, type: 'joincoop', username });
    }),
  };

  const gatewayInteractor = new GatewayInteractor(
    gatewayBlockchainPort as any,
    paymentRepository as any,
    accountDomainPort as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );

  const notificationHandler = new GatewayNotificationHandler(gatewayInteractor as any, redisPort as any);
  notificationHandler.onModuleInit();

  const poller = new SberStatementPollerService(
    repository as any,
    authService,
    statementClient,
    paymentRepository as any,
    noticeLog as any,
    { find: async () => null, save: async (s: any) => s } as any,
    messageChannel as any,
    logger as any
  );

  return {
    httpClient,
    authService,
    statementClient,
    poller,
    paymentsMap,
    unmatchedRows,
    walletBalances,
    councilDecisions,
    gatewayBlockchainPort,
    accountDomainPort,
    getCreds: () => credsRow,
  };
}

describe('sberpoll сквозной сценарий через локальный mTLS HTTPS-имитатор Sber API v2', () => {
  let pki: EphemeralMtlsPki;
  let server: https.Server;
  let baseUrl: string;
  let simState: SberSimulatorState;

  beforeAll(async () => {
    pki = createEphemeralMtlsPki('sber-e2e-pass');
    const started = await startLocalMtlsSberServer(pki);
    server = started.server;
    baseUrl = started.baseUrl;
    simState = started.state;
  });

  afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(pki.tmpDir, { recursive: true, force: true });
  });

  async function onboardConnectedHarness() {
    const h = createInMemoryHarness(baseUrl, pki.caPem);
    await h.authService.configureCredentials({
      env: SberEnvironment.PRODUCTION,
      accountNumber: '40703810038000110117',
      clientId: 'coop-client-e2e',
      clientSecret: 'coop-secret-e2e',
      pollIntervalMinutes: 5,
    });
    await h.authService.uploadCertificate(pki.validClientP12.toString('base64'), pki.passphrase);
    const redirectUri = 'https://coop.example/sberpoll/oauth';
    const { authorizeUrl } = await h.authService.createOAuthAuthorizeUrl(redirectUri);
    const oauthState = new URL(authorizeUrl).searchParams.get('state')!;
    await h.authService.completeOAuthAuthorization({
      code: 'auth-code-e2e',
      oauthState,
      redirectUri,
    });
    return h;
  }

  it('проходит mTLS-подключение, OAuth2 Read-Only обмен и отклоняет недоверенный .p12 на TLS-рукопожатии', async () => {
    const h = await onboardConnectedHarness();
    try {
      const creds = h.getCreds();
      expect(creds?.sber_token_scope).toBe('openid GET_STATEMENT_ACCOUNT');
      expect(creds?.sber_has_excessive_scopes).toBe(false);

      const conn = await h.statementClient.testConnection();
      expect(conn.ok).toBe(true);
      expect(conn.accountNumber).toBe('40703810038000110117');

      // Заменяем сертификат на недоверенный самоподписанный .p12 — mTLS-сервер обязан разорвать соединение
      await h.authService.uploadCertificate(pki.untrustedClientP12.toString('base64'), pki.passphrase);
      await expect(h.statementClient.testConnection()).rejects.toThrow();
    } finally {
      h.httpClient.destroyCachedAgent();
    }
  });

  it('проводит паевой взнос (DEPOSIT) по реальному формату выписки (RUR, operationId, пагинация) до зачисления в кошелёк и защищает от дубля', async () => {
    const h = await onboardConnectedHarness();
    try {
      const depositPayment: PaymentDomainInterface = {
        id: 'pay-dep-e2e',
        hash: '97d7c6837731208e900a89016ce6f4b120ecf658a529c5ccded98979143f6ce9',
        coopname: config.coopname,
        username: 'ant',
        quantity: 1500,
        symbol: 'RUB',
        type: PaymentTypeEnum.DEPOSIT,
        direction: PaymentDirectionEnum.INCOMING,
        status: PaymentStatusEnum.PENDING,
        provider: 'sberpoll',
        secret: '9ae6ddbf',
        memo: 'Паевой взнос по соглашению о ЦПП "Цифровой Кошелек" №9ae6ddbf. НДС не облагается.',
        created_at: new Date(),
        updated_at: new Date(),
      };
      h.paymentsMap.set(depositPayment.id!, depositPayment);

      // Страница 1: DEBIT (должен быть пропущен); Страница 2: реальный формат боевого Сбера (operationId, operationDate MSK, RUR)
      simState.pagesByDate.set('2026-12-15', [
        [
          {
            operationId: 'debit-op-1',
            operationDate: '2026-12-15T10:00:00',
            direction: SberStatementDirection.DEBIT,
            amount: { amount: '500.00', currencyName: 'RUR' },
            paymentPurpose: 'Комиссия банка',
          },
        ],
        [
          {
            operationId: 'ea9620de-7515-3889-b919-7f58a0081200',
            operationDate: '2026-12-15T14:22:10',
            direction: SberStatementDirection.CREDIT,
            amount: { amount: '1500.00', currencyName: 'RUR' },
            paymentPurpose: 'Паевой взнос по соглашению о ЦПП "Цифровой Кошелек" №9ae6ddbf. НДС не облагается.',
            rurTransfer: { payerName: 'Иванов Иван Иванович', payerInn: '770123456789' },
          },
        ],
      ]);

      const firstSync = await h.poller.syncByStatementDate('2026-12-15');
      expect(firstSync.pagesFetched).toBe(2);
      expect(firstSync.debitSkippedCount).toBe(1);
      expect(firstSync.creditProcessed).toBe(1);
      expect(firstSync.matchedCount).toBe(1);
      expect(firstSync.unmatchedCount).toBe(0);

      // Проверяем сквозное исполнение в GatewayNotificationHandler → GatewayInteractor → кошелёк
      expect(h.paymentsMap.get('pay-dep-e2e')?.status).toBe(PaymentStatusEnum.COMPLETED);
      expect(h.gatewayBlockchainPort.completeIncome).toHaveBeenCalledTimes(1);
      expect(h.gatewayBlockchainPort.completeIncome).toHaveBeenCalledWith({
        coopname: config.coopname,
        username: 'ant',
        quantity: '1500.0000 RUB',
        income_hash: depositPayment.hash,
      });
      expect(h.walletBalances.get('ant')).toBe(76892);

      // Повторная сверка того же дня — строго идемпотентна
      const secondSync = await h.poller.syncByStatementDate('2026-12-15');
      expect(secondSync.matchedCount).toBe(0);
      expect(secondSync.duplicateCount).toBe(1);
      expect(h.gatewayBlockchainPort.completeIncome).toHaveBeenCalledTimes(1);
      expect(h.walletBalances.get('ant')).toBe(76892);
    } finally {
      h.httpClient.destroyCachedAgent();
    }
  });

  it('автоматически обновляет истёкший токен при 401 и проводит вступительный взнос (REGISTRATION) до создания решения совета', async () => {
    const h = await onboardConnectedHarness();
    try {
      const regPayment: PaymentDomainInterface = {
        id: 'pay-reg-e2e',
        hash: '45540ba5acb722ec9451d450cc482ef401778d18a25fd09a825964f904dba30d',
        coopname: config.coopname,
        username: 'sbertest1352',
        quantity: 400,
        symbol: 'RUB',
        type: PaymentTypeEnum.REGISTRATION,
        direction: PaymentDirectionEnum.INCOMING,
        status: PaymentStatusEnum.PENDING,
        provider: 'sberpoll',
        secret: '45540ba5',
        memo: 'Вступительный и минимальный паевой взносы №45540ba5. НДС не облагается.',
        created_at: new Date(),
        updated_at: new Date(),
      };
      h.paymentsMap.set(regPayment.id!, regPayment);

      simState.pagesByDate.set('2026-12-21', [
        [
          {
            operationId: 'reg-op-2026-12-21',
            operationDate: '2026-12-21T23:15:14',
            direction: SberStatementDirection.CREDIT,
            amount: { amount: '400.00', currencyName: 'RUR' },
            paymentPurpose: 'Вступительный и минимальный паевой взносы №45540ba5. НДС не облагается.',
            rurTransfer: { payerName: 'Сберробот Тест Автоматический', payerInn: '770198765432' },
          },
        ],
      ]);

      // Имитируем протухание access_token на стороне банка: первый запрос вернёт 401, клиент обязан обновить токен и повторить
      const refreshesBefore = simState.refreshCount;
      simState.activeAccessToken = 'expired-on-bank-side';

      const sync = await h.poller.syncByStatementDate('2026-12-21');
      expect(simState.refreshCount).toBe(refreshesBefore + 1);
      expect(sync.matchedCount).toBe(1);
      expect(sync.unmatchedCount).toBe(0);

      // Проверяем сквозную регистрацию аккаунта и создание вопроса повестки совета
      expect(h.paymentsMap.get('pay-reg-e2e')?.status).toBe(PaymentStatusEnum.COMPLETED);
      expect(h.accountDomainPort.registerBlockchainAccount).toHaveBeenCalledTimes(1);
      expect(h.accountDomainPort.registerBlockchainAccount).toHaveBeenCalledWith('sbertest1352');
      expect(h.councilDecisions).toEqual([{ id: 1, type: 'joincoop', username: 'sbertest1352' }]);

      // Повторная сверка не создаёт дубликат решения
      const secondSync = await h.poller.syncByStatementDate('2026-12-21');
      expect(secondSync.matchedCount).toBe(0);
      expect(secondSync.duplicateCount).toBe(1);
      expect(h.accountDomainPort.registerBlockchainAccount).toHaveBeenCalledTimes(1);
    } finally {
      h.httpClient.destroyCachedAgent();
    }
  });

  it('сохраняет операцию без маркера в несопоставленные и зачисляет взнос после ручной привязки кассиром', async () => {
    const h = await onboardConnectedHarness();
    try {
      const pendingDeposit: PaymentDomainInterface = {
        id: 'pay-manual-e2e',
        hash: '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff',
        coopname: config.coopname,
        username: 'ant',
        quantity: 2500,
        symbol: 'RUB',
        type: PaymentTypeEnum.DEPOSIT,
        direction: PaymentDirectionEnum.INCOMING,
        status: PaymentStatusEnum.PENDING,
        provider: 'sberpoll',
        secret: '11223344',
        memo: 'Паевой взнос №11223344',
        created_at: new Date(),
        updated_at: new Date(),
      };
      h.paymentsMap.set(pendingDeposit.id!, pendingDeposit);

      simState.pagesByDate.set('2026-12-22', [
        [
          {
            operationId: 'unmatched-op-2500',
            operationDate: '2026-12-22T11:30:00',
            direction: SberStatementDirection.CREDIT,
            amount: { amount: '2500.00', currencyName: 'RUR' },
            paymentPurpose: 'Перевод паевого взноса без номера заявки',
          },
        ],
      ]);

      const sync = await h.poller.syncByStatementDate('2026-12-22');
      expect(sync.matchedCount).toBe(0);
      expect(sync.unmatchedCount).toBe(1);
      expect(h.unmatchedRows).toHaveLength(1);
      expect(h.unmatchedRows[0].reason_code).toBe(SberpollUnmatchedReasonCode.NO_MARKER);
      expect(h.paymentsMap.get('pay-manual-e2e')?.status).toBe(PaymentStatusEnum.PENDING);

      // Ручная привязка кассиром запускает тот же сквозной путь до зачисления в кошелёк
      const resolved = await h.poller.resolveUnmatchedTransaction({
        id: h.unmatchedRows[0].id,
        action: SberpollResolveUnmatchedAction.LINK_PAYMENT,
        paymentHash: pendingDeposit.hash,
        resolvedBy: 'ant',
      });
      expect(resolved.status).toBe(SberpollUnmatchedStatus.RESOLVED);
      expect(h.paymentsMap.get('pay-manual-e2e')?.status).toBe(PaymentStatusEnum.COMPLETED);
      expect(h.gatewayBlockchainPort.completeIncome).toHaveBeenCalledWith({
        coopname: config.coopname,
        username: 'ant',
        quantity: '2500.0000 RUB',
        income_hash: pendingDeposit.hash,
      });
      expect(h.walletBalances.get('ant')).toBe(75392 + 2500);
    } finally {
      h.httpClient.destroyCachedAgent();
    }
  });
});
