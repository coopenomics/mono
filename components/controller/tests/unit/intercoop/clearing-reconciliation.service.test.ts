import { createHash, webcrypto } from 'node:crypto';
import { PrivateKey } from '@wharfkit/antelope';
import { MemoryFactoryStorage } from '@coopenomics/docs-factory';
import type { INotificationPort } from '@coopenomics/innercoop';
import {
  buildObligationJcs,
  edgeIdOf,
  edgeKeyOf,
  GENESIS_LEDGER_HASH,
  IntercoopDocumentFormatVersion,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  IntercoopObligationDirection,
  nextLedgerHash,
  type IIntercoopHooksDispatcher,
} from '@coopenomics/intercoop';

(globalThis as unknown as { window?: { crypto: typeof webcrypto } }).window = { crypto: webcrypto };

import { Classes } from '@coopenomics/sdk';
import { IntercoopContract } from 'cooptypes';
import config from '~/config/config';
import { FederationClearingPortAdapter } from '~/application/intercoop/adapters/federation-clearing.adapter';
import { IntercoopClearingController } from '~/application/intercoop/controllers/intercoop-clearing.controller';
import type {
  AuthenticatedIntercoopPeer,
  IntercoopAuthenticatedRequest,
} from '~/application/intercoop/guards/intercoop-auth.guard';
import {
  ClearingReconciliationService,
  IntercoopClearingLimitMode,
} from '~/application/intercoop/services/clearing-reconciliation.service';
import { DocumentBundleService } from '~/application/intercoop/services/document-bundle.service';
import type { BlockchainPort } from '~/domain/common/ports/blockchain.port';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { IntercoopReconciliationStatus } from '~/domain/intercoop/enums/intercoop.enums';
import { INTERCOOP_LINK_CHANGED_EVENT } from '~/domain/intercoop/events/intercoop.events';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type {
  IntercoopLedgerEntryItem,
  IntercoopLedgerEntryRepository,
  IntercoopReconciliationItem,
  IntercoopReconciliationRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import type { RoleAssignmentRepository } from '~/domain/access-roles/role-assignment.repository';
import type { UserRepository } from '~/domain/user/repositories/user.repository';
import type { VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import type { PgFactoryStorage } from '~/infrastructure/generator/pg-factory-storage';
import type { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import type { WinstonLoggerService } from '~/application/logger/logger-app.service';

const PEER_CHAIN = 'e'.repeat(64);
const PEER_ACCOUNT = 'coopdelta';
const EDGE_KEY = edgeKeyOf(PEER_CHAIN, PEER_ACCOUNT);

function createMemoryClearingStores(initialLinks: IntercoopLinkDomainEntity[]) {
  const links = new Map<string, IntercoopLinkDomainEntity>();
  for (const l of initialLinks) {
    links.set(String(l.edge_key).toLowerCase(), l);
  }
  const entries = new Map<string, IntercoopLedgerEntryItem>();
  const reconciliations = new Map<string, IntercoopReconciliationItem>();
  let recCounter = 1;

  const linkRepo: IntercoopLinkRepository = {
    findByEdgeKey: jest.fn(async (ek: string) => links.get(ek.toLowerCase()) ?? null),
    findByPeer: jest.fn(async (cid: string, acc: string) => links.get(edgeKeyOf(cid, acc)) ?? null),
    findAllByCoopname: jest.fn(async () => [...links.values()]),
    findByStatuses: jest.fn(async (_c: string, statuses: IntercoopLinkStatus[]) =>
      [...links.values()].filter((l) => statuses.includes(l.status)),
    ),
    updateOffchainMeta: jest.fn(async (ek: string, meta: Record<string, unknown>) => {
      const target = links.get(ek.toLowerCase());
      if (target) Object.assign(target, meta);
    }),
    markAbsentByLinkId: jest.fn(),
  } as unknown as IntercoopLinkRepository;

  const ledgerEntryRepo: IntercoopLedgerEntryRepository = {
    async insertIfNotExists(entry) {
      const key = `${entry.edge_key.toLowerCase()}:${entry.seq}`;
      if (entries.has(key)) return false;
      entries.set(key, { ...entry, edge_key: entry.edge_key.toLowerCase(), created_at: new Date() });
      return true;
    },
    async findByEdge(edgeKey, periodId) {
      return [...entries.values()]
        .filter((e) => e.edge_key === edgeKey.toLowerCase())
        .filter((e) =>
          periodId === undefined
            ? true
            : periodId === null
              ? e.reconcile_period_id === null
              : e.reconcile_period_id === periodId,
        )
        .sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : 1));
    },
    async findByEdgeAndSeq(edgeKey, seq) {
      return entries.get(`${edgeKey.toLowerCase()}:${seq.toString()}`) ?? null;
    },
    async findByEdgeAndOpRef(edgeKey, opRef) {
      return (
        [...entries.values()].find(
          (e) => e.edge_key === edgeKey.toLowerCase() && e.op_ref === opRef.toLowerCase(),
        ) ?? null
      );
    },
    async findLatestByEdge(edgeKey) {
      const all = await this.findByEdge(edgeKey);
      return all.length > 0 ? all[all.length - 1] : null;
    },
    async findPaginatedByEdge(filter) {
      const list = await this.findByEdge(filter.edgeKey, filter.periodId);
      return { items: list, totalCount: list.length, totalPages: 1, currentPage: 1 };
    },
    async assignPeriod(edgeKey, fromSeq, toSeq, periodId) {
      let n = 0;
      for (const e of entries.values()) {
        if (
          e.edge_key === edgeKey.toLowerCase() &&
          e.reconcile_period_id === null &&
          BigInt(e.seq) >= fromSeq &&
          BigInt(e.seq) <= toSeq
        ) {
          e.reconcile_period_id = periodId;
          n += 1;
        }
      }
      return n;
    },
  };

  const reconciliationRepo: IntercoopReconciliationRepository = {
    async findByEdgeAndPeriod(edgeKey, periodId) {
      return reconciliations.get(`${edgeKey.toLowerCase()}:${periodId}`) ?? null;
    },
    async findByEdge(edgeKey) {
      return [...reconciliations.values()].filter((r) => r.edge_key === edgeKey.toLowerCase());
    },
    async findPaginatedByEdge(filter) {
      const list = await this.findByEdge(filter.edgeKey);
      return { items: list, totalCount: list.length, totalPages: 1, currentPage: 1 };
    },
    async findByEdgeAndStatus(edgeKey, status) {
      return [...reconciliations.values()].filter(
        (r) => r.edge_key === edgeKey.toLowerCase() && r.status === status,
      );
    },
    async findByActHash(edgeKey, actHash) {
      return (
        [...reconciliations.values()].find(
          (r) =>
            r.edge_key === edgeKey.toLowerCase() &&
            r.reconcile_act_hash?.toLowerCase() === actHash.toLowerCase(),
        ) ?? null
      );
    },
    async hasUnresolvedMismatch(edgeKey) {
      return [...reconciliations.values()].some(
        (r) =>
          r.edge_key === edgeKey.toLowerCase() &&
          r.status === IntercoopReconciliationStatus.MISMATCH,
      );
    },
    async create(item) {
      const rec: IntercoopReconciliationItem = {
        ...item,
        id: `reconcile-${recCounter++}`,
        edge_key: item.edge_key.toLowerCase(),
        created_at: new Date(),
        updated_at: new Date(),
      };
      reconciliations.set(`${rec.edge_key}:${rec.period_id}`, rec);
      return rec;
    },
    async upsertPeriod(item) {
      const key = `${item.edge_key.toLowerCase()}:${item.period_id}`;
      const existing = reconciliations.get(key);
      if (existing) {
        const updated: IntercoopReconciliationItem = {
          ...existing,
          ...item,
          edge_key: item.edge_key.toLowerCase(),
          updated_at: new Date(),
        };
        reconciliations.set(key, updated);
        return updated;
      }
      return this.create(item);
    },
    async updateStatus(id, status, patch) {
      for (const r of reconciliations.values()) {
        if (r.id === id) {
          r.status = status;
          if (patch?.reconcile_act_hash !== undefined) r.reconcile_act_hash = patch.reconcile_act_hash;
          if (patch?.settlement_reference !== undefined) r.settlement_reference = patch.settlement_reference;
          if (patch?.settled_at !== undefined) r.settled_at = patch.settled_at;
          r.updated_at = new Date();
        }
      }
    },
  };

  return { links, entries, reconciliations, linkRepo, ledgerEntryRepo, reconciliationRepo };
}

describe('ClearingReconciliationService, IntercoopClearingController & FEDERATION_CLEARING_PORT (99D-8)', () => {
  const coopKey = PrivateKey.generate('K1');
  const coopWif = coopKey.toWif();
  const peerKey = PrivateKey.generate('K1');
  const peerWif = peerKey.toWif();

  const mockLogger = {
    setContext: jest.fn(),
    warn: jest.fn(),
    log: jest.fn(),
    debug: jest.fn(),
    error: jest.fn(),
  } as unknown as WinstonLoggerService;

  function makeLink(overrides?: Partial<{
    edge_key: string;
    peer_chain_id: string;
    peer_account: string;
    status: IntercoopLinkStatus;
    outbound_balance: string;
    inbound_balance: string;
    open_balance_limit: string;
    decayed_clearing_vol: string;
    decay_updated_at: string | null;
    ledger_chain_hash: string;
    ledger_seq: string;
    enabled_apps: string[];
    endpoint_url: string | null;
    present: boolean;
  }>) {
    const edgeKey = overrides?.edge_key ?? EDGE_KEY;
    const status = overrides?.status ?? IntercoopLinkStatus.ACTIVE;
    return new IntercoopLinkDomainEntity(
      {
        _id: `id-${edgeKey.slice(0, 8)}`,
        block_num: 1,
        present: overrides?.present ?? true,
        status,
        endpoint_url: overrides?.endpoint_url !== undefined ? overrides.endpoint_url : 'https://delta.coop.example',
        peer_rpc_url: 'https://rpc.delta.example',
      },
      {
        link_id: edgeIdOf(edgeKey),
        coopname: config.coopname,
        edge_key: edgeKey,
        peer_chain_id: overrides?.peer_chain_id ?? PEER_CHAIN,
        peer_account: overrides?.peer_account ?? PEER_ACCOUNT,
        blockchain_status: status === IntercoopLinkStatus.ACTIVE ? 1 : 2,
        manifest_mode: IntercoopManifestMode.ANO_SIGNED,
        manifest_hash: '0'.repeat(64),
        protocol_min: 1,
        protocol_max: 1,
        outbound_balance: overrides?.outbound_balance ?? '0.0000 RUB',
        inbound_balance: overrides?.inbound_balance ?? '0.0000 RUB',
        open_balance_limit: overrides?.open_balance_limit ?? '50000.0000 RUB',
        decayed_clearing_vol: overrides?.decayed_clearing_vol ?? '100000000',
        decay_updated_at: overrides?.decay_updated_at !== undefined ? overrides.decay_updated_at : '2026-12-01T00:00:00.000Z',
        ledger_chain_hash: overrides?.ledger_chain_hash ?? GENESIS_LEDGER_HASH,
        ledger_seq: overrides?.ledger_seq ?? '0',
        last_reconcile_hash: GENESIS_LEDGER_HASH,
        last_reconcile_at: null,
        enabled_apps: overrides?.enabled_apps ?? ['marketplace', 'edubridge'],
      },
    );
  }

  function createServiceHarness(options?: {
    links?: IntercoopLinkDomainEntity[];
    httpRequestJson?: jest.Mock;
    blockchainTransact?: jest.Mock;
    roleAssignmentRepo?: RoleAssignmentRepository | null;
    userRepoOverrides?: Partial<UserRepository>;
  }) {
    const stores = createMemoryClearingStores(options?.links ?? [makeLink()]);
    const factoryStorage = new MemoryFactoryStorage();
    const httpClient = {
      requestJson: options?.httpRequestJson ?? jest.fn(),
    } as unknown as IntercoopHttpClient;

    const blockchain = {
      initialize: jest.fn(),
      transact: options?.blockchainTransact ?? jest.fn().mockResolvedValue({ transaction_id: 'tx1' }),
    } as unknown as BlockchainPort;

    const vault = {
      getWif: jest.fn().mockResolvedValue(coopWif),
    } as unknown as VaultDomainService;

    const userRepo = {
      findByRoles: jest.fn().mockResolvedValue([
        { username: 'chair1', subscriber_id: 'sub-chair', email: 'chair@coop.test', is_email_verified: true },
        { username: 'acc1', subscriber_id: 'sub-acc', email: 'acc@coop.test', is_email_verified: true },
      ]),
      findByUsername: jest.fn().mockResolvedValue(null),
      ...options?.userRepoOverrides,
    } as unknown as UserRepository;

    const notifications: INotificationPort = {
      notify: jest.fn().mockResolvedValue(undefined),
    } as unknown as INotificationPort;

    const hooksDispatcher: IIntercoopHooksDispatcher = {
      dispatchSync: jest.fn().mockResolvedValue({ applied: true }),
      dispatchRoute: jest.fn().mockResolvedValue({ ok: true }),
      dispatchClearingEvent: jest.fn().mockResolvedValue({ acknowledged: true }),
    };

    const eventEmitter = { emit: jest.fn() };

    const docService = new DocumentBundleService(
      factoryStorage as unknown as PgFactoryStorage,
      stores.linkRepo,
      httpClient,
      vault,
      mockLogger,
      null,
    );

    const service = new ClearingReconciliationService(
      stores.linkRepo,
      stores.ledgerEntryRepo,
      stores.reconciliationRepo,
      docService,
      httpClient,
      blockchain,
      vault,
      userRepo,
      mockLogger,
      notifications,
      hooksDispatcher,
      eventEmitter as never,
      options?.roleAssignmentRepo ?? null,
    );

    const controller = new IntercoopClearingController(service);
    const portAdapter = new FederationClearingPortAdapter(service);

    return {
      ...stores,
      factoryStorage,
      httpClient,
      blockchain,
      vault,
      userRepo,
      notifications,
      hooksDispatcher,
      eventEmitter,
      docService,
      service,
      controller,
      portAdapter,
    };
  }

  it('JCS и бегущий хэш H_n совпадают байт-в-байт с C++ контрактом intercoop и симметричны на обеих сторонах', () => {
    const localChain = config.blockchain.id.toLowerCase();
    const localCoop = config.coopname.toLowerCase();
    const opRef = '1'.repeat(64);
    const docHash = '2'.repeat(64);

    // Ручная эталонная ASCII-сборка, идентичная C++ Intercoop::build_obligation_jcs
    const cppJcs =
      `{"amount":"1500.0000 RUB","app":"marketplace","creditor":"${PEER_CHAIN}:${PEER_ACCOUNT}",` +
      `"debtor":"${localChain}:${localCoop}","doc_hash":"${docHash}","op_ref":"${opRef}","seq":1}`;

    const tsJcs = buildObligationJcs({
      amount: '1500.0000 RUB',
      app: 'marketplace',
      creditor_chain_id: PEER_CHAIN,
      creditor_account: PEER_ACCOUNT,
      debtor_chain_id: localChain,
      debtor_account: localCoop,
      doc_hash: docHash,
      op_ref: opRef,
      seq: 1n,
    });
    expect(tsJcs).toBe(cppJcs);

    const expectedCppHash = createHash('sha256')
      .update(Buffer.concat([Buffer.alloc(32, 0), Buffer.from(cppJcs, 'utf-8')]))
      .digest('hex');

    const { service } = createServiceHarness();
    const computedOutbound = service.computeExpectedObligationHash({
      prevHash: GENESIS_LEDGER_HASH,
      amountAsset: '1500.0000 RUB',
      app: 'marketplace',
      direction: IntercoopObligationDirection.OUTBOUND,
      peerChainId: PEER_CHAIN,
      peerAccount: PEER_ACCOUNT,
      docHash,
      opRef,
      seq: 1n,
    });

    expect(computedOutbound).toBe(expectedCppHash);
    expect(nextLedgerHash(GENESIS_LEDGER_HASH, cppJcs)).toBe(expectedCppHash);

    // На противоположной стороне (партнёр записывает INBOUND) creditor=PEER, debtor=LOCAL → тот же H_1!
    const peerSideJcs = buildObligationJcs({
      amount: '1500.0000 RUB',
      app: 'marketplace',
      creditor_chain_id: PEER_CHAIN,
      creditor_account: PEER_ACCOUNT,
      debtor_chain_id: localChain,
      debtor_account: localCoop,
      doc_hash: docHash,
      op_ref: opRef,
      seq: 1n,
    });
    expect(nextLedgerHash(GENESIS_LEDGER_HASH, peerSideJcs)).toBe(computedOutbound);
  });

  it('поддерживает оба режима лимита: 0 (предоплата на w.wal.share) и > 0 (fundclearing + recordoblg)', async () => {
    // 1. Режим лимита 0 (предоплата)
    const prepaymentLink = makeLink({
      open_balance_limit: '0.0000 RUB',
      outbound_balance: '0.0000 RUB',
      inbound_balance: '0.0000 RUB',
    });
    const prep = createServiceHarness({ links: [prepaymentLink] });

    // Открытие непокрытого нетто-сальдо при лимите 0 отклоняется до обращения в цепь
    await expect(
      prep.portAdapter.recordObligation({
        peer: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
        direction: IntercoopObligationDirection.OUTBOUND,
        app: 'marketplace',
        amount: { amount: '500.0000', unit: 'RUB' },
        op_ref: '1'.repeat(64),
        doc_hash: '2'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_EDGE_LIMIT_EXCEEDED });
    expect(prep.blockchain.transact).not.toHaveBeenCalled();

    // fundclearing при лимите 0 запрещён (работает штатная предоплата на w.wal.share)
    await expect(
      prep.service.fundClearing({
        edgeKey: EDGE_KEY,
        amount: { amount: '500.0000', unit: 'RUB' },
        processHash: '3'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_EDGE_LIMIT_EXCEEDED });

    // 2. Режим лимита > 0 (клиринг)
    const httpMock = jest.fn(async (opts: { path: string; body?: { ledger_chain_hash: string; seq: string; edge_key: string } }) => ({
      edge_key: opts.body!.edge_key,
      seq: opts.body!.seq,
      ledger_chain_hash: opts.body!.ledger_chain_hash,
      matched: true,
    }));
    const clearing = createServiceHarness({ httpRequestJson: httpMock });

    const funded = await clearing.service.fundClearing({
      edgeKey: EDGE_KEY,
      amount: { amount: '10000.0000', unit: 'RUB' },
      processHash: '4'.repeat(64),
    });
    expect(funded.amount).toBe('10000.0000 RUB');
    expect(clearing.blockchain.transact).toHaveBeenCalledWith(
      expect.objectContaining({
        account: IntercoopContract.contractName.production,
        name: IntercoopContract.Actions.FundClearing.actionName,
      }),
    );

    const rec = await clearing.portAdapter.recordObligation({
      peer: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
      direction: IntercoopObligationDirection.OUTBOUND,
      app: 'marketplace',
      amount: { amount: '1500.0000', unit: 'RUB' },
      op_ref: '5'.repeat(64),
      doc_hash: '6'.repeat(64),
    });
    expect(rec.seq).toBe('1');
    expect(rec.edge_key).toBe(EDGE_KEY);
    expect(httpMock).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/intercoop/clearing/confirm', method: 'POST' }),
    );

    // Повторный вызов с тем же op_ref идемпотентен (без повторного transact)
    const callsBefore = (clearing.blockchain.transact as jest.Mock).mock.calls.length;
    const dup = await clearing.portAdapter.recordObligation({
      peer: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
      direction: IntercoopObligationDirection.OUTBOUND,
      app: 'marketplace',
      amount: { amount: '1500.0000', unit: 'RUB' },
      op_ref: '5'.repeat(64),
      doc_hash: '6'.repeat(64),
    });
    expect(dup).toEqual(rec);
    expect((clearing.blockchain.transact as jest.Mock).mock.calls.length).toBe(callsBefore);
    // Повтор op_ref с другим содержимым — отказ, а не выдача чужой записи
    await expect(
      clearing.portAdapter.recordObligation({
        peer: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
        direction: IntercoopObligationDirection.OUTBOUND,
        app: 'marketplace',
        amount: { amount: '9999.0000', unit: 'RUB' },
        op_ref: '5'.repeat(64),
        doc_hash: '6'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_OP_REF });

    // getConversionRate на Фазе 1 = 1:1 при совпадении валют и отказ при разных
    const quote = await clearing.portAdapter.getConversionRate({ from_unit: 'RUB', to_unit: 'RUB' });
    expect(quote.rate).toBe('1');
    expect(quote.oracle_source).toBe('identity');
    await expect(
      clearing.portAdapter.getConversionRate({ from_unit: 'RUB', to_unit: 'KZT' }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_CURRENCY_MISMATCH });

    // getEdgeBalance возвращает актуальный лимит и затухший вес W_clear
    const bal = await clearing.portAdapter.getEdgeBalance({
      peer: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
    });
    expect(bal.open_balance_limit).toEqual({ amount: '50000.0000', unit: 'RUB' });
    expect(bal.available_outbound_limit).toEqual({ amount: '50000.0000', unit: 'RUB' });
  });

  it('при INTERCOOP_LEDGER_HASH_MISMATCH уведомляет бухгалтера и председателя, переводит в degraded и блокирует закрытие периода (NFR7)', async () => {
    const httpMismatch = jest.fn().mockResolvedValue({
      edge_key: edgeKeyOf(config.blockchain.id, config.coopname),
      seq: '1',
      ledger_chain_hash: 'f'.repeat(64),
      matched: false,
    });

    const h = createServiceHarness({ httpRequestJson: httpMismatch });

    await expect(
      h.service.recordObligation({
        peer: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
        direction: IntercoopObligationDirection.OUTBOUND,
        app: 'marketplace',
        amount: { amount: '1000.0000', unit: 'RUB' },
        op_ref: '7'.repeat(64),
        doc_hash: '8'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH });

    // Зарегистрирована запись MISMATCH
    expect(await h.reconciliationRepo.hasUnresolvedMismatch(EDGE_KEY)).toBe(true);
    // Уведомлены председатель и бухгалтер
    expect(h.userRepo.findByRoles).toHaveBeenCalledWith(['chairman', 'accountant']);
    expect(h.notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          reasonCode: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
        }),
      }),
    );
    // Отправлен setdegraded и эмитнуто событие смены статуса ребра
    expect(h.blockchain.transact).toHaveBeenCalledWith(
      expect.objectContaining({ name: IntercoopContract.Actions.SetDegraded.actionName }),
    );
    expect(h.eventEmitter.emit).toHaveBeenCalledWith(
      INTERCOOP_LINK_CHANGED_EVENT,
      expect.objectContaining({
        status: IntercoopLinkStatus.DEGRADED,
        reason_code: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
      }),
    );

    // Закрытие периода и новое клиринговое финансирование жёстко заблокированы
    await expect(
      h.service.initiatePeriodReconciliation({ edgeKey: EDGE_KEY, periodId: '2026-12' }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH });
    await expect(
      h.service.fundClearing({
        edgeKey: EDGE_KEY,
        amount: { amount: '100.0000', unit: 'RUB' },
        processHash: 'd'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH });

    // Входящий POST /intercoop/clearing/reconcile также отклоняется
    const peerReq = {
      intercoopPeer: {
        chain_id: PEER_CHAIN,
        account: PEER_ACCOUNT,
        edge_key: EDGE_KEY,
        public_key: peerKey.toPublic().toString(),
      } satisfies AuthenticatedIntercoopPeer,
    } as unknown as IntercoopAuthenticatedRequest;

    await expect(
      h.controller.reconcile(peerReq, {
        edge_key: EDGE_KEY,
        period_id: '2026-12',
        expected_ledger_hash: GENESIS_LEDGER_HASH,
        reconcile_act_hash: '9'.repeat(64),
        net_amount: { amount: '1000.0000', unit: 'RUB' },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH });
  });

  it('регистрирует ошибку целостности и блокирует запись, если цепь отклонила recordoblg по INTERCOOP_LEDGER_HASH_MISMATCH', async () => {
    const blockchainTransact = jest.fn(async (action: { name: string }) => {
      if (action.name === IntercoopContract.Actions.RecordOblg.actionName) {
        throw new Error(
          'assertion failure with message: INTERCOOP_LEDGER_HASH_MISMATCH: Бегущий контрольный хэш книги ребра расходится с ожидаемым',
        );
      }
      return { transaction_id: 'tx-degraded' };
    });
    const h = createServiceHarness({ blockchainTransact });

    await expect(
      h.service.recordObligation({
        peer: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
        direction: IntercoopObligationDirection.OUTBOUND,
        app: 'marketplace',
        amount: { amount: '100.0000', unit: 'RUB' },
        op_ref: 'a'.repeat(64),
        doc_hash: 'b'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH });

    expect(await h.reconciliationRepo.hasUnresolvedMismatch(EDGE_KEY)).toBe(true);
    expect(h.notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          reasonCode: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
        }),
      }),
    );
    expect(await h.ledgerEntryRepo.findByEdgeAndSeq(EDGE_KEY, 1n)).toBeNull();
    await expect(
      h.service.initiatePeriodReconciliation({ edgeKey: EDGE_KEY, periodId: '2026-12-chain' }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH });
  });

  it('handleClearingReconcile проверяет семантику Акта сверки по локальной книге до подписания', async () => {
    const makePeerBundle = async (override: Record<string, unknown> = {}) => {
      const actHtml = '<!DOCTYPE html><html><body>Акт сверки</body></html>';
      const htmlBuf = Buffer.from(actHtml, 'utf-8');
      const docHash = createHash('sha256').update(htmlBuf).digest('hex');
      const actMeta = {
        title: 'Акт сверки и зачёта обязательств (2026-12b)',
        registry_id: 0,
        period_id: '2026-12b',
        edge_key: edgeKeyOf(config.blockchain.id, config.coopname),
        coopname: PEER_ACCOUNT,
        peer_account: config.coopname,
        peer_chain_id: config.blockchain.id,
        limit_mode: 'clearing',
        from_seq: '1',
        to_seq: '2',
        expected_ledger_hash: 'a'.repeat(64),
        outbound_total: '10000.0000',
        inbound_total: '6000.0000',
        offset_amount: '6000.0000',
        net_amount: '4000.0000',
        unit: 'RUB',
        apps: ['edubridge', 'marketplace'],
        ...override,
      };
      const signed = await new Classes.Document(peerWif).signDocument(
        {
          full_title: actMeta.title,
          html: actHtml,
          hash: docHash.toUpperCase(),
          meta: actMeta,
          binary: htmlBuf.toString('base64'),
        },
        PEER_ACCOUNT,
        1,
      );
      const bundle = {
        format_version: IntercoopDocumentFormatVersion.V2,
        doc_hash: docHash,
        meta: actMeta,
        html_base64: htmlBuf.toString('base64'),
        signatures: [
          {
            id: signed.signatures[0].id,
            signer: signed.signatures[0].signer,
            public_key: signed.signatures[0].public_key,
            signature: signed.signatures[0].signature,
            signed_at: signed.signatures[0].signed_at,
            signed_hash: signed.signatures[0].signed_hash.toLowerCase(),
          },
        ],
      };
      return { docHash, bundle };
    };
    const createReceiveHarness = async (bundleDocHash: string, bundle: unknown) => {
      const link = makeLink({
        outbound_balance: '0.0000 RUB',
        inbound_balance: '0.0000 RUB',
        ledger_seq: '2',
        ledger_chain_hash: 'a'.repeat(64),
      });
      const h = createServiceHarness({
        links: [link],
        httpRequestJson: jest.fn(async () => bundle),
      });
      await h.ledgerEntryRepo.insertIfNotExists({
        edge_key: EDGE_KEY,
        seq: '1',
        direction: IntercoopObligationDirection.INBOUND,
        app: 'marketplace',
        amount: '10000.0000',
        unit: 'RUB',
        op_ref: '1'.repeat(64),
        doc_hash: '2'.repeat(64),
        ledger_chain_hash: '8'.repeat(64),
        reconcile_period_id: null,
        block_num: 10,
        trx_id: 't1',
      });
      await h.ledgerEntryRepo.insertIfNotExists({
        edge_key: EDGE_KEY,
        seq: '2',
        direction: IntercoopObligationDirection.OUTBOUND,
        app: 'edubridge',
        amount: '6000.0000',
        unit: 'RUB',
        op_ref: '3'.repeat(64),
        doc_hash: '4'.repeat(64),
        ledger_chain_hash: 'a'.repeat(64),
        reconcile_period_id: null,
        block_num: 11,
        trx_id: 't2',
      });
      return { h, bundleDocHash };
    };
    const peerAuth: AuthenticatedIntercoopPeer = {
      chain_id: PEER_CHAIN,
      account: PEER_ACCOUNT,
      edge_key: EDGE_KEY,
      public_key: peerKey.toPublic().toString(),
    };

    const validBundle = await makePeerBundle();
    const validAgent = await createReceiveHarness(validBundle.docHash, validBundle.bundle);
    const accepted = await validAgent.h.controller.reconcile(
      { intercoopPeer: peerAuth } as IntercoopAuthenticatedRequest,
      {
        edge_key: EDGE_KEY,
        period_id: '2026-12b',
        expected_ledger_hash: 'a'.repeat(64),
        reconcile_act_hash: validBundle.docHash,
        net_amount: { amount: '4000.0000', unit: 'RUB' },
      },
    );
    expect(accepted.accepted).toBe(true);
    const countersigned = await validAgent.h.docService.getDocumentBundle(validBundle.docHash);
    expect(countersigned.signatures.map((sig) => sig.signer)).toEqual([
      PEER_ACCOUNT,
      config.coopname,
    ]);
    const storedPeriod = await validAgent.h.reconciliationRepo.findByEdgeAndPeriod(EDGE_KEY, '2026-12b');
    expect(storedPeriod?.status).toBe(IntercoopReconciliationStatus.PENDING_SIGN);

    // Подделанное нетто-сальдо в подписанном инициатором акте отклоняется до нашей подписи
    const forgedBundle = await makePeerBundle({ net_amount: '9999.0000' });
    const forgedAgent = await createReceiveHarness(forgedBundle.docHash, forgedBundle.bundle);
    await expect(
      forgedAgent.h.controller.reconcile(
        { intercoopPeer: peerAuth } as IntercoopAuthenticatedRequest,
        {
          edge_key: EDGE_KEY,
          period_id: '2026-12b',
          expected_ledger_hash: 'a'.repeat(64),
          reconcile_act_hash: forgedBundle.docHash,
          net_amount: { amount: '9999.0000', unit: 'RUB' },
        },
      ),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD });
    const notCountersigned = await forgedAgent.h.docService.getDocumentBundle(forgedBundle.docHash);
    expect(notCountersigned.signatures).toHaveLength(1);
  });

  it('проводит полный цикл: расшифровка по приложениям → двусторонний Акт сверки → intercoop::reconcile → onClearingEvent → банковское погашение intercoop::settle', async () => {
    const link = makeLink({
      outbound_balance: '10000.0000 RUB',
      inbound_balance: '6000.0000 RUB',
      open_balance_limit: '50000.0000 RUB',
      ledger_seq: '2',
      ledger_chain_hash: 'a'.repeat(64),
    });

    // Подменяем httpClient, имитируя партнёра, который подписывает Акт сверки своим ключом
    let partnerSignedBundle: unknown = null;
    const httpMock = jest.fn(async (opts: { path: string; method?: string; body?: Record<string, unknown> }) => {
      if (opts.path === '/intercoop/clearing/reconcile' && opts.method === 'POST') {
        const actHash = String(opts.body!.reconcile_act_hash);
        const initiatorBundle = await h.docService.getDocumentBundle(actHash);
        const html = Buffer.from(initiatorBundle.html_base64!, 'base64').toString('utf-8');
        // Партнёр дописывает свою подпись поверх документа через @coopenomics/signing
        const partnerSigned = await new Classes.Document(peerWif).signDocument(
          {
            full_title: String(initiatorBundle.meta.title ?? ''),
            html,
            hash: actHash.toUpperCase(),
            meta: initiatorBundle.meta,
            binary: initiatorBundle.html_base64!,
          },
          PEER_ACCOUNT,
          2,
        );
        const peerSig = partnerSigned.signatures[0];
        partnerSignedBundle = {
          ...initiatorBundle,
          signatures: [
            ...initiatorBundle.signatures,
            {
              id: 2,
              signer: peerSig.signer,
              public_key: peerSig.public_key,
              signature: peerSig.signature,
              signed_at: peerSig.signed_at,
              signed_hash: peerSig.signed_hash.toLowerCase(),
            },
          ],
        };
        return {
          edge_key: opts.body!.edge_key,
          period_id: opts.body!.period_id,
          reconcile_act_hash: actHash,
          accepted: true,
        };
      }
      if (opts.path.startsWith('/intercoop/documents/') && opts.method === 'GET') {
        return partnerSignedBundle;
      }
      throw new Error(`Unexpected peer HTTP call: ${opts.method} ${opts.path}`);
    });

    const h = createServiceHarness({ links: [link], httpRequestJson: httpMock });

    await h.ledgerEntryRepo.insertIfNotExists({
      edge_key: EDGE_KEY,
      seq: '1',
      direction: IntercoopObligationDirection.OUTBOUND,
      app: 'marketplace',
      amount: '10000.0000',
      unit: 'RUB',
      op_ref: '1'.repeat(64),
      doc_hash: '2'.repeat(64),
      ledger_chain_hash: '9'.repeat(64),
      reconcile_period_id: null,
      block_num: 10,
      trx_id: 't1',
    });
    await h.ledgerEntryRepo.insertIfNotExists({
      edge_key: EDGE_KEY,
      seq: '2',
      direction: IntercoopObligationDirection.INBOUND,
      app: 'edubridge',
      amount: '6000.0000',
      unit: 'RUB',
      op_ref: '3'.repeat(64),
      doc_hash: '4'.repeat(64),
      ledger_chain_hash: 'a'.repeat(64),
      reconcile_period_id: null,
      block_num: 11,
      trx_id: 't2',
    });

    // 1. Построчная расшифровка по приложениям
    const breakdown = await h.service.getPeriodBreakdown(EDGE_KEY);
    expect(breakdown.limit_mode).toBe(IntercoopClearingLimitMode.CLEARING);
    expect(breakdown.by_app.map((g) => g.app)).toEqual(['edubridge', 'marketplace']);
    expect(breakdown.outbound_total).toBe('10000.0000');
    expect(breakdown.inbound_total).toBe('6000.0000');
    expect(breakdown.offset_amount).toBe('6000.0000');
    expect(breakdown.net_amount).toBe('4000.0000');

    // 2. Инициация закрытия периода: генерация Акта + подпись кооператива + отправка партнёру + fetchFromPeer с 2 подписями
    const initiated = await h.service.initiatePeriodReconciliation({
      edgeKey: EDGE_KEY,
      periodId: '2026-12',
    });
    expect(initiated.peer_accepted).toBe(true);
    expect(initiated.reconciliation.status).toBe(IntercoopReconciliationStatus.PENDING_SIGN);

    // 3. Финализация периода: intercoop::reconcile в цепи с 2 подписями + onClearingEvent('periodClosed')
    const finalized = await h.service.finalizePeriodReconciliation({
      edgeKey: EDGE_KEY,
      periodId: '2026-12',
    });
    expect(finalized.reconciliation.status).toBe(IntercoopReconciliationStatus.RECONCILED);
    expect(finalized.offset_amount).toBe('6000.0000');
    expect(finalized.net_amount).toBe('4000.0000');
    expect(h.blockchain.transact).toHaveBeenCalledWith(
      expect.objectContaining({
        account: IntercoopContract.contractName.production,
        name: IntercoopContract.Actions.Reconcile.actionName,
        data: expect.objectContaining({
          edge_key: EDGE_KEY,
          expected_ledger_hash: 'a'.repeat(64),
          reconcile_act: expect.objectContaining({
            signatures: expect.arrayContaining([
              expect.objectContaining({ signer: config.coopname }),
              expect.objectContaining({ signer: PEER_ACCOUNT }),
            ]),
          }),
        }),
      }),
    );

    // Хук onClearingEvent('periodClosed') разослан обоим приложениям ребра
    expect(h.hooksDispatcher.dispatchClearingEvent).toHaveBeenCalledTimes(2);
    expect(h.hooksDispatcher.dispatchClearingEvent).toHaveBeenCalledWith(
      'marketplace',
      expect.objectContaining({ kind: 'periodClosed', period_id: '2026-12', edge_key: EDGE_KEY }),
    );
    expect(h.hooksDispatcher.dispatchClearingEvent).toHaveBeenCalledWith(
      'edubridge',
      expect.objectContaining({ kind: 'periodClosed', period_id: '2026-12', edge_key: EDGE_KEY }),
    );

    // 4. Ручная фиксация банковского погашения нетто-сальдо (4000.0000 RUB)
    // Превышение баланса отклоняется заранее
    link.outbound_balance = '4000.0000 RUB';
    link.inbound_balance = '4000.0000 RUB';
    await expect(
      h.service.recordBankSettlement({
        edgeKey: EDGE_KEY,
        periodId: '2026-12',
        direction: IntercoopObligationDirection.INBOUND,
        amount: { amount: '4000.0000', unit: 'RUB' },
        settlementReference: 'ПП № 123 от 31.12.2026',
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD });
    link.inbound_balance = '0.0000 RUB';
    await expect(
      h.service.recordBankSettlement({
        edgeKey: EDGE_KEY,
        periodId: '2026-12',
        direction: IntercoopObligationDirection.OUTBOUND,
        amount: { amount: '5000.0000', unit: 'RUB' },
        settlementReference: 'ПП № 123 от 31.12.2026',
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_SETTLE_AMOUNT_EXCEEDS_BALANCE });

    const settled = await h.service.recordBankSettlement({
      edgeKey: EDGE_KEY,
      periodId: '2026-12',
      direction: IntercoopObligationDirection.OUTBOUND,
      amount: { amount: '4000.0000', unit: 'RUB' },
      settlementReference: 'ПП № 123 от 31.12.2026',
    });
    expect(settled.status).toBe(IntercoopReconciliationStatus.SETTLED);
    expect(h.blockchain.transact).toHaveBeenCalledWith(
      expect.objectContaining({
        name: IntercoopContract.Actions.Settle.actionName,
        data: expect.objectContaining({
          edge_key: EDGE_KEY,
          amount: '4000.0000 RUB',
          settlement_hash: settled.settlement_hash,
        }),
      }),
    );

    // Повторное погашение уже закрытого периода запрещено
    const transactCalls = (h.blockchain.transact as jest.Mock).mock.calls.length;
    await expect(
      h.service.recordBankSettlement({
        edgeKey: EDGE_KEY,
        periodId: '2026-12',
        direction: IntercoopObligationDirection.OUTBOUND,
        amount: { amount: '4000.0000', unit: 'RUB' },
        settlementReference: 'ПП № 123 от 31.12.2026',
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_RECONCILE_REQUIRED });
    expect((h.blockchain.transact as jest.Mock).mock.calls.length).toBe(transactCalls);
  });

  it('плановый cron tickdecay обрабатывает строго ОДНО активное ребро за вызов (самое старое decay_updated_at)', async () => {
    const prevEnabled = config.intercoop.enabled;
    config.intercoop.enabled = true;
    try {
      const nowMs = Date.parse('2026-12-31T12:00:00.000Z');
      const edgeOldest = edgeKeyOf('1'.repeat(64), 'coopone');
      const edgeNewer = edgeKeyOf('2'.repeat(64), 'cooptwo');
      const edgeFresh = edgeKeyOf('3'.repeat(64), 'coopthree');

      const h = createServiceHarness({
        links: [
          makeLink({
            edge_key: edgeNewer,
            peer_chain_id: '2'.repeat(64),
            peer_account: 'cooptwo',
            decayed_clearing_vol: '500000',
            decay_updated_at: '2026-12-29T00:00:00.000Z',
          }),
          makeLink({
            edge_key: edgeOldest,
            peer_chain_id: '1'.repeat(64),
            peer_account: 'coopone',
            decayed_clearing_vol: '700000',
            decay_updated_at: '2026-12-20T00:00:00.000Z',
          }),
          makeLink({
            edge_key: edgeFresh,
            peer_chain_id: '3'.repeat(64),
            peer_account: 'coopthree',
            decayed_clearing_vol: '900000',
            decay_updated_at: '2026-12-31T10:00:00.000Z',
          }),
        ],
      });

      const res = await h.service.runScheduledTickDecay(nowMs);
      expect(res).toEqual({ ticked: true, edge_key: edgeOldest });
      expect(h.blockchain.transact).toHaveBeenCalledTimes(1);
      expect(h.blockchain.transact).toHaveBeenCalledWith(
        expect.objectContaining({
          name: IntercoopContract.Actions.TickDecay.actionName,
          data: { coopname: config.coopname, edge_key: edgeOldest },
        }),
      );
    } finally {
      config.intercoop.enabled = prevEnabled;
    }
  });

  it('уведомляет бухгалтера из таблицы role_assignments (роль accountant) при INTERCOOP_LEDGER_HASH_MISMATCH', async () => {
    const roleAssignmentRepo = {
      findActive: jest.fn().mockResolvedValue([
        {
          id: 1,
          coopname: config.coopname,
          username: 'assignedacc',
          extension_name: null,
          role: 'accountant',
          assigned_by: 'chair1',
          assigned_at: new Date(),
        },
      ]),
      findActiveByUser: jest.fn(),
      assign: jest.fn(),
      revoke: jest.fn(),
    } as unknown as RoleAssignmentRepository;

    const h = createServiceHarness({
      roleAssignmentRepo,
      userRepoOverrides: {
        findByRoles: jest.fn().mockResolvedValue([
          { username: 'chair1', subscriber_id: 'sub-chair', email: 'chair@coop.test', is_email_verified: true },
        ]),
        findByUsername: jest.fn().mockResolvedValue({
          username: 'assignedacc',
          subscriber_id: 'sub-assigned-acc',
          email: 'assigned-acc@coop.test',
          is_email_verified: true,
        }),
      },
    });

    await h.service.registerIntegrityMismatch(
      makeLink(),
      1n,
      '1'.repeat(64),
      '2'.repeat(64),
    );

    expect(h.notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        to: expect.arrayContaining([
          expect.objectContaining({ username: 'chair1', subscriberId: 'sub-chair' }),
          expect.objectContaining({ username: 'assignedacc', subscriberId: 'sub-assigned-acc' }),
        ]),
      }),
    );
  });

  it('handleClearingReconcile отклоняет Акт сверки с подписью от чужого ключа, не принадлежащего партнёру', async () => {
    const rogueKey = PrivateKey.generate('K1');
    const actHtml = '<!DOCTYPE html><html><body>Акт сверки</body></html>';
    const htmlBuf = Buffer.from(actHtml, 'utf-8');
    const docHash = createHash('sha256').update(htmlBuf).digest('hex');
    const actMeta = {
      title: 'Акт сверки (2026-12c)',
      registry_id: 0,
      period_id: '2026-12c',
      edge_key: edgeKeyOf(config.blockchain.id, config.coopname),
      coopname: PEER_ACCOUNT,
      peer_account: config.coopname,
      peer_chain_id: config.blockchain.id,
      limit_mode: 'clearing',
      from_seq: '1',
      to_seq: '1',
      expected_ledger_hash: 'a'.repeat(64),
      outbound_total: '1000.0000',
      inbound_total: '0.0000',
      offset_amount: '0.0000',
      net_amount: '1000.0000',
      unit: 'RUB',
      apps: ['marketplace'],
    };
    const rogueSigned = await new Classes.Document(rogueKey.toWif()).signDocument(
      {
        full_title: actMeta.title,
        html: actHtml,
        hash: docHash.toUpperCase(),
        meta: actMeta,
        binary: htmlBuf.toString('base64'),
      },
      PEER_ACCOUNT,
      1,
    );
    const bundle = {
      format_version: IntercoopDocumentFormatVersion.V2,
      doc_hash: docHash,
      meta: actMeta,
      html_base64: htmlBuf.toString('base64'),
      signatures: [
        {
          id: 1,
          signer: PEER_ACCOUNT,
          public_key: rogueSigned.signatures[0].public_key,
          signature: rogueSigned.signatures[0].signature,
          signed_at: rogueSigned.signatures[0].signed_at,
          signed_hash: rogueSigned.signatures[0].signed_hash.toLowerCase(),
        },
      ],
    };

    const h = createServiceHarness({
      links: [makeLink({ ledger_seq: '1', ledger_chain_hash: 'a'.repeat(64) })],
      httpRequestJson: jest.fn().mockResolvedValue(bundle),
    });
    await h.ledgerEntryRepo.insertIfNotExists({
      edge_key: EDGE_KEY,
      seq: '1',
      direction: IntercoopObligationDirection.INBOUND,
      app: 'marketplace',
      amount: '1000.0000',
      unit: 'RUB',
      op_ref: '1'.repeat(64),
      doc_hash: '2'.repeat(64),
      ledger_chain_hash: 'a'.repeat(64),
      reconcile_period_id: null,
      block_num: 10,
      trx_id: 't1',
    });

    const peerAuth: AuthenticatedIntercoopPeer = {
      chain_id: PEER_CHAIN,
      account: PEER_ACCOUNT,
      edge_key: EDGE_KEY,
      public_key: peerKey.toPublic().toString(),
    };
    await expect(
      h.controller.reconcile(
        { intercoopPeer: peerAuth } as IntercoopAuthenticatedRequest,
        {
          edge_key: EDGE_KEY,
          period_id: '2026-12c',
          expected_ledger_hash: 'a'.repeat(64),
          reconcile_act_hash: docHash,
          net_amount: { amount: '1000.0000', unit: 'RUB' },
        },
      ),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE });
  });

  it('handleClearingConfirm отклоняет seq=0 и неверную валюту/приложение на шаге currentSeq+1', async () => {
    const h = createServiceHarness();
    const peerAuth: AuthenticatedIntercoopPeer = {
      chain_id: PEER_CHAIN,
      account: PEER_ACCOUNT,
      edge_key: EDGE_KEY,
      public_key: peerKey.toPublic().toString(),
    };
    const peerReq = { intercoopPeer: peerAuth } as IntercoopAuthenticatedRequest;

    await expect(
      h.controller.confirm(peerReq, {
        edge_key: EDGE_KEY,
        seq: '0',
        ledger_chain_hash: GENESIS_LEDGER_HASH,
        op_ref: '1'.repeat(64),
        doc_hash: '2'.repeat(64),
        amount: { amount: '100.0000', unit: 'RUB' },
        direction: IntercoopObligationDirection.INBOUND,
        app: 'marketplace',
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_LEDGER_SEQ_MISMATCH });

    // Пропуск seq (2 при локальном 0) — отказ по порядку, а не ложная порча книги
    await expect(
      h.controller.confirm(peerReq, {
        edge_key: EDGE_KEY,
        seq: '2',
        ledger_chain_hash: 'a'.repeat(64),
        op_ref: '1'.repeat(64),
        doc_hash: '2'.repeat(64),
        amount: { amount: '100.0000', unit: 'RUB' },
        direction: IntercoopObligationDirection.INBOUND,
        app: 'marketplace',
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_LEDGER_SEQ_MISMATCH });
    expect(await h.reconciliationRepo.hasUnresolvedMismatch(EDGE_KEY)).toBe(false);

    // Неверная валюта KZT на ребре RUB при seq = currentSeq + 1 не должна подтверждаться
    const expectedWrongCurrencyHash = h.service.computeExpectedObligationHash({
      prevHash: GENESIS_LEDGER_HASH,
      amountAsset: '100.0000 KZT',
      app: 'marketplace',
      direction: IntercoopObligationDirection.INBOUND,
      peerChainId: PEER_CHAIN,
      peerAccount: PEER_ACCOUNT,
      docHash: '2'.repeat(64),
      opRef: '1'.repeat(64),
      seq: 1n,
    });
    const confirmResp = await h.controller.confirm(peerReq, {
      edge_key: EDGE_KEY,
      seq: '1',
      ledger_chain_hash: expectedWrongCurrencyHash,
      op_ref: '1'.repeat(64),
      doc_hash: '2'.repeat(64),
      amount: { amount: '100.0000', unit: 'KZT' },
      direction: IntercoopObligationDirection.INBOUND,
      app: 'marketplace',
    });
    expect(confirmResp.matched).toBe(false);
    expect(await h.reconciliationRepo.hasUnresolvedMismatch(EDGE_KEY)).toBe(true);
  });
});
