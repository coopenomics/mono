import { register as globalRegistry } from 'prom-client';
import { IntercoopErrorCode, IntercoopLinkStatus, IntercoopManifestMode } from '@coopenomics/intercoop';
import config from '~/config/config';
import {
  IntercoopHoldMetricResult,
  IntercoopMetricsService,
  IntercoopVerifyFailureKind,
} from '~/application/intercoop/services/intercoop-metrics.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';

describe('IntercoopMetricsService (NFR20)', () => {
  const originalEnabled = config.intercoop.enabled;

  beforeEach(() => {
    config.intercoop.enabled = true;
  });

  afterEach(() => {
    config.intercoop.enabled = originalEnabled;
  });

  function createHarness() {
    const logger = {
      setContext: jest.fn(),
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };

    const sampleLink = new IntercoopLinkDomainEntity(
      {
        _id: 'a'.repeat(64),
        present: true,
        status: IntercoopLinkStatus.ACTIVE,
        endpoint_url: 'https://partner.example',
        peer_rpc_url: 'https://rpc.partner.example',
        degraded_reason: null,
        peer_org_meta: { short_name: 'ПК Партнёр' },
        last_attested_at: new Date('2026-12-31T00:00:00.000Z'),
        unreachable_since: null,
      },
      {
        link_id: '1',
        coopname: config.coopname,
        edge_key: 'a'.repeat(64),
        peer_chain_id: '11'.repeat(32),
        peer_account: 'partnercoop',
        blockchain_status: 1,
        manifest_mode: IntercoopManifestMode.ANO_SIGNED,
        manifest_hash: 'b'.repeat(64),
        protocol_min: 1,
        protocol_max: 2,
        outbound_balance: '150.0000 RUB',
        inbound_balance: '40.0000 RUB',
        open_balance_limit: '500.0000 RUB',
        decayed_clearing_vol: '2500000',
        decay_updated_at: new Date('2026-12-31T00:00:00.000Z').toISOString(),
        ledger_chain_hash: 'c'.repeat(64),
        ledger_seq: '5',
        last_reconcile_hash: '',
        last_reconcile_at: null,
        enabled_apps: ['marketplace'],
      },
    );

    const linkRepo = {
      findAllByCoopname: jest.fn().mockResolvedValue([sampleLink]),
    };

    const changelogRepo = {
      countByApp: jest.fn().mockResolvedValue({ marketplace: 42, capital: 7 }),
    };

    const cursorRepo = {
      findAll: jest.fn().mockResolvedValue([
        {
          edge_key: sampleLink.edge_key,
          app: 'marketplace',
          last_sync_at: new Date('2026-12-31T00:00:00.000Z'),
        },
      ]),
    };

    const service = new IntercoopMetricsService(
      logger as never,
      linkRepo as never,
      changelogRepo as never,
      cursorRepo as never,
    );

    return { service, logger, linkRepo, changelogRepo, cursorRepo, sampleLink };
  }

  it('экспортирует все 7 метрик intercoop_* на общем реестре Prometheus и обновляет gauges', async () => {
    const { service } = createHarness();
    const nowMs = new Date('2026-12-31T00:00:15.000Z').getTime();

    await service.refresh(nowMs);
    service.recordHoldOutcome('partnercoop', IntercoopHoldMetricResult.RESERVED, 'INTERCOOP_HOLD_RESERVED');
    service.recordVerifyFailure(
      'partnercoop',
      IntercoopVerifyFailureKind.AUTH_SIGNATURE,
      IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      { route: '/intercoop/holds/reserve' },
    );

    const output = await globalRegistry.metrics();

    expect(output).toContain('intercoop_lag_seconds');
    expect(output).toContain('intercoop_log_size');
    expect(output).toContain('intercoop_link_state');
    expect(output).toContain('intercoop_holds_total');
    expect(output).toContain('intercoop_verify_failed_total');
    expect(output).toContain('intercoop_edge_balance');
    expect(output).toContain('intercoop_clearing_weight');

    // Проверяем конкретные значения gauges (15 с задержки, 42 записи marketplace, нетто 110 RUB)
    expect(output).toContain('intercoop_log_size{app="marketplace"} 42');
    expect(output).toContain('intercoop_link_state{peer="partnercoop@11111111"} 1');
    expect(output).toContain('intercoop_edge_balance{peer="partnercoop@11111111",unit="RUB"} 110');
    expect(output).toContain('intercoop_lag_seconds{peer="partnercoop@11111111",app="marketplace"} 15');
  });

  it('пишет структурированный аудит кодов INTERCOOP_* в журнал при отказе проверки', () => {
    const { service, logger } = createHarness();

    service.recordVerifyFailure(
      'partnercoop',
      IntercoopVerifyFailureKind.ATTESTATION,
      IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
      { contract: 'intercoop' },
    );

    expect(logger.warn).toHaveBeenCalledTimes(1);
    const loggedLine = String(logger.warn.mock.calls[0][0]);
    expect(loggedLine).toContain('intercoop_audit');
    expect(loggedLine).toContain(IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH);
    expect(loggedLine).toContain('"subsystem":"intercoop"');
    expect(loggedLine).toContain('"outcome":"error"');
  });

  it('пропускает refresh, если флаг config.intercoop.enabled выключен', async () => {
    config.intercoop.enabled = false;
    const { service, linkRepo } = createHarness();

    await service.refresh();

    expect(linkRepo.findAllByCoopname).not.toHaveBeenCalled();
  });
});
