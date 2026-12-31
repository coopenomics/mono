import {
  edgeIdOf,
  edgeKeyOf,
  GENESIS_LEDGER_HASH,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  IntercoopObligationDirection,
} from '@coopenomics/intercoop';
import { IntercoopContract } from 'cooptypes';
import config from '~/config/config';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { IntercoopReconciliationStatus } from '~/domain/intercoop/enums/intercoop.enums';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type {
  IntercoopLedgerEntryItem,
  IntercoopLedgerEntryRepository,
  IntercoopReconciliationItem,
  IntercoopReconciliationRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { IntercoopLedgerActionIndexer } from '~/infrastructure/intercoop/sync/intercoop-ledger-action.indexer';
import type { WinstonLoggerService } from '~/application/logger/logger-app.service';
import type { IAction } from '~/types/common';

const PEER_CHAIN = 'c'.repeat(64);
const PEER_ACCOUNT = 'coopgamma';
const EDGE_KEY = edgeKeyOf(PEER_CHAIN, PEER_ACCOUNT);

function createInMemoryRepos() {
  const entries = new Map<string, IntercoopLedgerEntryItem>();
  const reconciliations = new Map<string, IntercoopReconciliationItem>();
  let recSeq = 1;

  const ledgerEntryRepo: IntercoopLedgerEntryRepository = {
    async insertIfNotExists(entry) {
      const key = `${entry.edge_key.toLowerCase()}:${entry.seq}`;
      if (entries.has(key)) return false;
      entries.set(key, { ...entry, edge_key: entry.edge_key.toLowerCase(), created_at: new Date() });
      return true;
    },
    async findByEdge(edgeKey, periodId) {
      return [...entries.values()]
        .filter((item) => item.edge_key === edgeKey.toLowerCase())
        .filter((item) =>
          periodId === undefined
            ? true
            : periodId === null
              ? item.reconcile_period_id === null
              : item.reconcile_period_id === periodId,
        )
        .sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : 1));
    },
    async findByEdgeAndSeq(edgeKey, seq) {
      return entries.get(`${edgeKey.toLowerCase()}:${seq.toString()}`) ?? null;
    },
    async findByEdgeAndOpRef(edgeKey, opRef) {
      return (
        [...entries.values()].find(
          (item) => item.edge_key === edgeKey.toLowerCase() && item.op_ref === opRef.toLowerCase(),
        ) ?? null
      );
    },
    async findLatestByEdge(edgeKey) {
      const list = await this.findByEdge(edgeKey);
      return list.length > 0 ? list[list.length - 1] : null;
    },
    async findPaginatedByEdge(filter) {
      const list = await this.findByEdge(filter.edgeKey, filter.periodId);
      return { items: list, totalCount: list.length, totalPages: 1, currentPage: 1 };
    },
    async assignPeriod(edgeKey, fromSeq, toSeq, periodId) {
      let count = 0;
      for (const item of entries.values()) {
        if (
          item.edge_key === edgeKey.toLowerCase() &&
          item.reconcile_period_id === null &&
          BigInt(item.seq) >= fromSeq &&
          BigInt(item.seq) <= toSeq
        ) {
          item.reconcile_period_id = periodId;
          count += 1;
        }
      }
      return count;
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
        id: `rec-${recSeq++}`,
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
      for (const rec of reconciliations.values()) {
        if (rec.id === id) {
          rec.status = status;
          if (patch?.reconcile_act_hash !== undefined) rec.reconcile_act_hash = patch.reconcile_act_hash;
          if (patch?.settlement_reference !== undefined) rec.settlement_reference = patch.settlement_reference;
          if (patch?.settled_at !== undefined) rec.settled_at = patch.settled_at;
          rec.updated_at = new Date();
        }
      }
    },
  };

  return { entries, reconciliations, ledgerEntryRepo, reconciliationRepo };
}

describe('IntercoopLedgerActionIndexer (99D-8)', () => {
  const mockLogger = {
    setContext: jest.fn(),
    warn: jest.fn(),
    log: jest.fn(),
    debug: jest.fn(),
    error: jest.fn(),
  } as unknown as WinstonLoggerService;

  function makeAction(name: string, data: Record<string, unknown>, blockNum = 100): IAction {
    return {
      account: IntercoopContract.contractName.production,
      name,
      data,
      block_num: blockNum,
      transaction_id: 'f'.repeat(64),
      global_sequence: String(blockNum),
    } as unknown as IAction;
  }

  it('идемпотентно индексирует recordoblg по (edge_key, seq) и игнорирует чужой кооператив', async () => {
    const { ledgerEntryRepo, reconciliationRepo } = createInMemoryRepos();
    const linkRepo = { findByEdgeKey: jest.fn().mockResolvedValue(null) } as unknown as IntercoopLinkRepository;
    const indexer = new IntercoopLedgerActionIndexer(
      ledgerEntryRepo,
      reconciliationRepo,
      linkRepo,
      mockLogger,
    );

    // Чужой кооператив — пропускается
    const ignored = await indexer.handleRecordOblg(
      makeAction('recordoblg', {
        coopname: 'othercoop',
        edge_key: EDGE_KEY,
        direction: IntercoopContract.ObligationDirection.OUTBOUND,
        app: 'marketplace',
        amount: '1000.0000 RUB',
        op_ref: '1'.repeat(64),
        doc_hash: '2'.repeat(64),
        seq: 1,
        expected_chain_hash: '3'.repeat(64),
      }),
    );
    expect(ignored).toBe(false);

    const ownAction = makeAction('recordoblg', {
      coopname: config.coopname,
      edge_key: EDGE_KEY,
      direction: IntercoopContract.ObligationDirection.OUTBOUND,
      app: 'marketplace',
      amount: '1500.0000 RUB',
      op_ref: '1'.repeat(64),
      doc_hash: '2'.repeat(64),
      seq: 1,
      expected_chain_hash: '3'.repeat(64),
    });

    expect(await indexer.handleRecordOblg(ownAction)).toBe(true);
    // Повторное событие (idempotency)
    expect(await indexer.handleRecordOblg(ownAction)).toBe(false);

    const stored = await ledgerEntryRepo.findByEdgeAndSeq(EDGE_KEY, 1n);
    expect(stored).not.toBeNull();
    expect(stored!.direction).toBe(IntercoopObligationDirection.OUTBOUND);
    expect(stored!.app).toBe('marketplace');
    expect(stored!.amount).toBe('1500.0000');
    expect(stored!.unit).toBe('RUB');
    expect(stored!.doc_hash).toBe('2'.repeat(64));
  });

  it('индексирует reconcile и settle, привязывая записи к периоду и закрывая статус до SETTLED', async () => {
    const { ledgerEntryRepo, reconciliationRepo } = createInMemoryRepos();
    const link = new IntercoopLinkDomainEntity(
      {
        _id: 'link-2',
        block_num: 1,
        present: true,
        status: IntercoopLinkStatus.ACTIVE,
      },
      {
        link_id: edgeIdOf(EDGE_KEY),
        coopname: config.coopname,
        edge_key: EDGE_KEY,
        peer_chain_id: PEER_CHAIN,
        peer_account: PEER_ACCOUNT,
        blockchain_status: 1,
        manifest_mode: IntercoopManifestMode.ANO_SIGNED,
        manifest_hash: '0'.repeat(64),
        protocol_min: 1,
        protocol_max: 1,
        outbound_balance: '0.0000 RUB',
        inbound_balance: '0.0000 RUB',
        open_balance_limit: '50000.0000 RUB',
        decayed_clearing_vol: '0',
        decay_updated_at: null,
        ledger_chain_hash: GENESIS_LEDGER_HASH,
        ledger_seq: '0',
        last_reconcile_hash: GENESIS_LEDGER_HASH,
        last_reconcile_at: null,
        enabled_apps: ['marketplace', 'edubridge'],
      },
    );
    const linkRepo = { findByEdgeKey: jest.fn().mockResolvedValue(link) } as unknown as IntercoopLinkRepository;
    const indexer = new IntercoopLedgerActionIndexer(
      ledgerEntryRepo,
      reconciliationRepo,
      linkRepo,
      mockLogger,
    );

    await indexer.handleRecordOblg(
      makeAction('recordoblg', {
        coopname: config.coopname,
        edge_key: EDGE_KEY,
        direction: IntercoopContract.ObligationDirection.OUTBOUND,
        app: 'marketplace',
        amount: '10000.0000 RUB',
        op_ref: '1'.repeat(64),
        doc_hash: '2'.repeat(64),
        seq: 1,
        expected_chain_hash: 'a'.repeat(64),
      }),
    );
    await indexer.handleRecordOblg(
      makeAction('recordoblg', {
        coopname: config.coopname,
        edge_key: EDGE_KEY,
        direction: IntercoopContract.ObligationDirection.INBOUND,
        app: 'edubridge',
        amount: '6000.0000 RUB',
        op_ref: '3'.repeat(64),
        doc_hash: '4'.repeat(64),
        seq: 2,
        expected_chain_hash: 'b'.repeat(64),
      }),
    );

    const actDocHash = '5'.repeat(64);
    const actChainHash = '6'.repeat(64);
    await indexer.handleReconcile(
      makeAction('reconcile', {
        coopname: config.coopname,
        edge_key: EDGE_KEY,
        expected_ledger_hash: 'b'.repeat(64),
        reconcile_act_hash: actChainHash,
        reconcile_act: { doc_hash: actDocHash, hash: actChainHash },
      }),
    );

    const periods = await reconciliationRepo.findByEdge(EDGE_KEY);
    expect(periods).toHaveLength(1);
    expect(periods[0].status).toBe(IntercoopReconciliationStatus.RECONCILED);
    expect(periods[0].outbound_total).toBe('10000.0000');
    expect(periods[0].inbound_total).toBe('6000.0000');
    expect(periods[0].net_amount).toBe('4000.0000');

    // Обе записи книги привязаны к period_id
    const periodEntries = await ledgerEntryRepo.findByEdge(EDGE_KEY, periods[0].period_id);
    expect(periodEntries).toHaveLength(2);

    // Событие settle переводит период в SETTLED
    await indexer.handleSettle(
      makeAction('settle', {
        coopname: config.coopname,
        edge_key: EDGE_KEY,
        direction: IntercoopContract.ObligationDirection.OUTBOUND,
        amount: '4000.0000 RUB',
        settlement_hash: '7'.repeat(64),
      }),
    );

    const afterSettle = await reconciliationRepo.findByEdge(EDGE_KEY);
    expect(afterSettle[0].status).toBe(IntercoopReconciliationStatus.SETTLED);
    expect(afterSettle[0].settled_at).not.toBeNull();
  });

  it('сохраняет точность валюты > 4 знаков в handleReconcile и гасит периоды в порядке FIFO в handleSettle', async () => {
    const { ledgerEntryRepo, reconciliationRepo } = createInMemoryRepos();
    const link = new IntercoopLinkDomainEntity(
      { _id: 'link-3', block_num: 1, present: true, status: IntercoopLinkStatus.ACTIVE },
      {
        link_id: edgeIdOf(EDGE_KEY),
        coopname: config.coopname,
        edge_key: EDGE_KEY,
        peer_chain_id: PEER_CHAIN,
        peer_account: PEER_ACCOUNT,
        blockchain_status: 1,
        manifest_mode: IntercoopManifestMode.ANO_SIGNED,
        manifest_hash: '0'.repeat(64),
        protocol_min: 1,
        protocol_max: 1,
        outbound_balance: '0.00000500 BTC',
        inbound_balance: '0.00000000 BTC',
        open_balance_limit: '1.00000000 BTC',
        decayed_clearing_vol: '0',
        decay_updated_at: null,
        ledger_chain_hash: GENESIS_LEDGER_HASH,
        ledger_seq: '2',
        last_reconcile_hash: GENESIS_LEDGER_HASH,
        last_reconcile_at: null,
        enabled_apps: ['marketplace'],
      },
    );
    const linkRepo = { findByEdgeKey: jest.fn().mockResolvedValue(link) } as unknown as IntercoopLinkRepository;
    const indexer = new IntercoopLedgerActionIndexer(
      ledgerEntryRepo,
      reconciliationRepo,
      linkRepo,
      mockLogger,
    );

    // Период 1 с нетто 0.00000200 BTC (< 0.0001) не должен ошибочно считаться нулевым (SETTLED)
    const act1 = '1'.repeat(64);
    await reconciliationRepo.create({
      edge_key: EDGE_KEY,
      period_id: '2026-11',
      status: IntercoopReconciliationStatus.PENDING_SIGN,
      from_seq: '1',
      to_seq: '1',
      expected_ledger_hash: 'a'.repeat(64),
      reconcile_act_hash: act1,
      outbound_total: '0.00000200',
      inbound_total: '0.00000000',
      net_amount: '0.00000200',
      unit: 'BTC',
      settlement_reference: null,
      settled_at: null,
    });
    await indexer.handleReconcile(
      makeAction('reconcile', {
        coopname: config.coopname,
        edge_key: EDGE_KEY,
        expected_ledger_hash: 'a'.repeat(64),
        reconcile_act_hash: act1,
        reconcile_act: { doc_hash: act1, hash: act1 },
      }),
    );
    const p1 = await reconciliationRepo.findByEdgeAndPeriod(EDGE_KEY, '2026-11');
    expect(p1?.status).toBe(IntercoopReconciliationStatus.RECONCILED);

    // Период 2 (новее) тоже RECONCILED; findByEdgeAndStatus в БД отдаёт DESC (новее первым)
    await reconciliationRepo.create({
      edge_key: EDGE_KEY,
      period_id: '2026-12',
      status: IntercoopReconciliationStatus.RECONCILED,
      from_seq: '2',
      to_seq: '2',
      expected_ledger_hash: 'b'.repeat(64),
      reconcile_act_hash: '2'.repeat(64),
      outbound_total: '0.00000300',
      inbound_total: '0.00000000',
      net_amount: '0.00000300',
      unit: 'BTC',
      settlement_reference: null,
      settled_at: null,
    });
    jest.spyOn(reconciliationRepo, 'findByEdgeAndStatus').mockResolvedValueOnce([
      (await reconciliationRepo.findByEdgeAndPeriod(EDGE_KEY, '2026-12'))!,
      (await reconciliationRepo.findByEdgeAndPeriod(EDGE_KEY, '2026-11'))!,
    ]);

    await indexer.handleSettle(
      makeAction('settle', {
        coopname: config.coopname,
        edge_key: EDGE_KEY,
        direction: IntercoopContract.ObligationDirection.OUTBOUND,
        amount: '0.00000200 BTC',
        settlement_hash: '9'.repeat(64),
      }),
    );

    expect((await reconciliationRepo.findByEdgeAndPeriod(EDGE_KEY, '2026-11'))?.status).toBe(
      IntercoopReconciliationStatus.SETTLED,
    );
    expect((await reconciliationRepo.findByEdgeAndPeriod(EDGE_KEY, '2026-12'))?.status).toBe(
      IntercoopReconciliationStatus.RECONCILED,
    );
  });
});
