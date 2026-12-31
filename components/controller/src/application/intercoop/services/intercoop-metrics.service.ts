import { Inject, Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { type Counter, type Gauge, register as globalRegistry } from 'prom-client';
import { IntercoopErrorCode, IntercoopLinkStatus } from '@coopenomics/intercoop';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { ensureCounter, ensureGauge } from '~/application/metrics/prom-metrics.utils';
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_CHANGELOG_REPOSITORY,
  INTERCOOP_PEER_CURSOR_REPOSITORY,
  type IntercoopChangelogRepository,
  type IntercoopPeerCursorRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import {
  decayApply,
  parseAssetToMinorUnits,
  parseTimestampMs,
} from '~/infrastructure/intercoop/math/intercoop-clearing-math.util';

const REFRESH_MS = Number(process.env.INTERCOOP_METRICS_INTERVAL_MS) || 60_000;

export enum IntercoopHoldMetricResult {
  RESERVED = 'reserved',
  COMMITTED = 'committed',
  RELEASED = 'released',
  EXPIRED = 'expired',
  COMPENSATED = 'compensated',
  REJECTED = 'rejected',
}

export enum IntercoopVerifyFailureKind {
  AUTH_SIGNATURE = 'auth_signature',
  REPLAY = 'replay',
  ATTESTATION = 'attestation',
  MANIFEST = 'manifest',
  ENVELOPE_SIGNATURE = 'envelope_signature',
  LEDGER_HASH = 'ledger_hash',
  DOCUMENT_BUNDLE = 'document_bundle',
  RATE_LIMIT = 'rate_limit',
}

export interface IntercoopAuditEventInput {
  code: IntercoopErrorCode | string;
  action: string;
  outcome: 'ok' | 'error';
  peer?: string;
  edgeKey?: string;
  app?: string;
  details?: Record<string, unknown>;
}

const LINK_STATUS_TO_NUMERIC: Readonly<Record<IntercoopLinkStatus, number>> = {
  [IntercoopLinkStatus.PROPOSED]: 0,
  [IntercoopLinkStatus.ACTIVE]: 1,
  [IntercoopLinkStatus.DEGRADED]: 2,
  [IntercoopLinkStatus.PAUSED]: 3,
  [IntercoopLinkStatus.SUSPENDED]: 4,
  [IntercoopLinkStatus.CLOSED]: 5,
};

/**
 * Экспортирует 7 Prometheus-метрик Федерации v4.0 (`intercoop_*`) на глобальном
 * реестре `prom-client` (отдаётся на `GET /metrics` вместе с `PlatformMetricsService`)
 * и ведёт структурированный журнал аудита кодов `INTERCOOP_*` (NFR20).
 */
@Injectable()
export class IntercoopMetricsService {
  private readonly lagSeconds: Gauge<string>;
  private readonly logSize: Gauge<string>;
  private readonly linkState: Gauge<string>;
  private readonly holdsTotal: Counter<string>;
  private readonly verifyFailedTotal: Counter<string>;
  private readonly edgeBalance: Gauge<string>;
  private readonly clearingWeight: Gauge<string>;

  constructor(
    private readonly logger: WinstonLoggerService,
    @Inject(INTERCOOP_LINK_REPOSITORY)
    private readonly linkRepo: IntercoopLinkRepository,
    @Inject(INTERCOOP_CHANGELOG_REPOSITORY)
    private readonly changelogRepo: IntercoopChangelogRepository,
    @Inject(INTERCOOP_PEER_CURSOR_REPOSITORY)
    private readonly cursorRepo: IntercoopPeerCursorRepository,
  ) {
    this.logger.setContext(IntercoopMetricsService.name);

    this.lagSeconds = ensureGauge(globalRegistry, {
      name: 'intercoop_lag_seconds',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга
      help: 'Задержка синхронизации журнала репликации по ребру и приложению, секунды',
      labelNames: ['peer', 'app'],
    });

    this.logSize = ensureGauge(globalRegistry, {
      name: 'intercoop_log_size',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга
      help: 'Количество записей в локальном журнале репликации intercoop_changelog по приложению',
      labelNames: ['app'],
    });

    this.linkState = ensureGauge(globalRegistry, {
      name: 'intercoop_link_state',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга
      help: 'Текущее состояние федеративной связи (0=proposed, 1=active, 2=degraded, 3=paused, 4=suspended, 5=closed)',
      labelNames: ['peer'],
    });

    this.holdsTotal = ensureCounter(globalRegistry, {
      name: 'intercoop_holds_total',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга
      help: 'Счётчик операций двухфазного каскадного резерва по партнёру и исходу',
      labelNames: ['peer', 'result'],
    });

    this.verifyFailedTotal = ensureCounter(globalRegistry, {
      name: 'intercoop_verify_failed_total',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга
      help: 'Счётчик отказов криптографической проверки, аттестации, лимитов и целостности книги',
      labelNames: ['peer', 'kind'],
    });

    this.edgeBalance = ensureGauge(globalRegistry, {
      name: 'intercoop_edge_balance',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга
      help: 'Чистое открытое сальдо по федеративному ребру (outbound - inbound) в учётной валюте',
      labelNames: ['peer', 'unit'],
    });

    this.clearingWeight = ensureGauge(globalRegistry, {
      name: 'intercoop_clearing_weight',
      // i18n-ignore: справка Prometheus-метрики, техническая строка для мониторинга
      help: 'Текущий экспоненциально затухающий он-чейн вес клиринга W_clear по ребру',
      labelNames: ['peer'],
    });
  }

  /** Периодический пересчёт gauges Федерации v4.0. */
  @Interval('intercoop-metrics', REFRESH_MS)
  async refresh(nowMs = Date.now()): Promise<void> {
    if (!config.intercoop.enabled) return;
    try {
      const [links, logCounts, cursors] = await Promise.all([
        this.linkRepo.findAllByCoopname(config.coopname),
        this.changelogRepo.countByApp(),
        this.cursorRepo.findAll(),
      ]);

      this.updateLogSizeGauge(logCounts);
      const peerByEdge = this.updateLinkGauges(links, nowMs);
      this.updateLagGauge(cursors, peerByEdge, nowMs);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Не удалось обновить метрики Федерации: ${message}`);
    }
  }

  /** Фиксирует исход операции двухфазного резерва и записывает структурированный аудит. */
  recordHoldOutcome(
    peer: string,
    result: IntercoopHoldMetricResult,
    code?: IntercoopErrorCode | string,
  ): void {
    try {
      const peerLabel = this.normalizePeerLabel(peer);
      this.holdsTotal.inc({ peer: peerLabel, result });
      if (code) {
        this.recordAuditEvent({
          code,
          action: `hold.${result}`,
          outcome: result === IntercoopHoldMetricResult.REJECTED ? 'error' : 'ok',
          peer: peerLabel,
        });
      }
    } catch {
      // Телеметрия не должна прерывать бизнес-операцию
    }
  }

  /** Фиксирует отказ проверки подписи/аттестации/хэша/лимита с кодом `INTERCOOP_*`. */
  recordVerifyFailure(
    peer: string,
    kind: IntercoopVerifyFailureKind,
    code: IntercoopErrorCode | string,
    details?: Record<string, unknown>,
  ): void {
    try {
      const peerLabel = this.normalizePeerLabel(peer);
      this.verifyFailedTotal.inc({ peer: peerLabel, kind });
      this.recordAuditEvent({
        code,
        action: `verify.${kind}`,
        outcome: 'error',
        peer: peerLabel,
        details,
      });
    } catch {
      // Телеметрия не должна прерывать бизнес-операцию
    }
  }

  /** Обновляет метрику задержки синхронизации сразу после обработки пакета репликации. */
  recordPeerLag(peer: string, app: string, lagSeconds: number): void {
    try {
      if (!Number.isFinite(lagSeconds)) return;
      this.lagSeconds.set(
        { peer: this.normalizePeerLabel(peer), app: app || 'intercoop' },
        Math.max(0, lagSeconds),
      );
    } catch {
      // Телеметрия не должна прерывать бизнес-операцию
    }
  }

  /** Структурированная запись аудита кодов `INTERCOOP_*` для мониторинга и разбора инцидентов. */
  recordAuditEvent(event: IntercoopAuditEventInput): void {
    const payload = {
      subsystem: 'intercoop',
      code: String(event.code),
      action: event.action,
      outcome: event.outcome,
      ...(event.peer ? { peer: this.normalizePeerLabel(event.peer) } : {}),
      ...(event.edgeKey ? { edge_key: event.edgeKey.toLowerCase() } : {}),
      ...(event.app ? { app: event.app } : {}),
      ...(event.details ? { details: event.details } : {}),
      timestamp: new Date().toISOString(),
    };
    const serialized = JSON.stringify(payload);
    if (event.outcome === 'error') {
      this.logger.warn(`intercoop_audit ${serialized}`);
    } else {
      this.logger.log(`intercoop_audit ${serialized}`);
    }
  }

  private updateLogSizeGauge(logCounts: Record<string, number>): void {
    this.logSize.reset();
    for (const [app, count] of Object.entries(logCounts)) {
      this.logSize.set({ app }, Number.isFinite(count) ? count : 0);
    }
  }

  private updateLinkGauges(links: IntercoopLinkDomainEntity[], nowMs: number): Map<string, string> {
    this.linkState.reset();
    this.edgeBalance.reset();
    this.clearingWeight.reset();

    const peerByEdge = new Map<string, string>();
    const halfLifeSec = BigInt(config.intercoop.clearing_half_life_days) * 86_400n;

    for (const link of links) {
      if (link.present === false || !link.edge_key) continue;
      const peerLabel = this.formatLinkPeerLabel(link);
      peerByEdge.set(link.edge_key.toLowerCase(), peerLabel);
      this.recordSingleLinkMetrics(link, peerLabel, nowMs, halfLifeSec);
    }

    return peerByEdge;
  }

  private recordSingleLinkMetrics(
    link: IntercoopLinkDomainEntity,
    peerLabel: string,
    nowMs: number,
    halfLifeSec: bigint,
  ): void {
    this.linkState.set({ peer: peerLabel }, LINK_STATUS_TO_NUMERIC[link.status] ?? 0);

    const outbound = parseAssetToMinorUnits(link.outbound_balance);
    const inbound = parseAssetToMinorUnits(link.inbound_balance);
    const limit = parseAssetToMinorUnits(link.open_balance_limit);
    const unit = limit.unit || outbound.unit || inbound.unit || 'RUB';
    const divisor = 10 ** (limit.unit ? limit.precision : outbound.precision);

    const netMajor = Number(outbound.minor - inbound.minor) / divisor;
    this.edgeBalance.set({ peer: peerLabel, unit }, Number.isFinite(netMajor) ? netMajor : 0);
    this.clearingWeight.set(
      { peer: peerLabel },
      this.computeClearingWeightMajor(link, nowMs, halfLifeSec, divisor),
    );
  }

  private computeClearingWeightMajor(
    link: IntercoopLinkDomainEntity,
    nowMs: number,
    halfLifeSec: bigint,
    divisor: number,
  ): number {
    const updatedMs = parseTimestampMs(link.decay_updated_at);
    const dtSec = updatedMs !== null && nowMs > updatedMs ? BigInt(Math.floor((nowMs - updatedMs) / 1000)) : 0n;
    const weightMajor = Number(decayApply(BigInt(link.decayed_clearing_vol ?? '0'), dtSec, halfLifeSec)) / divisor;
    return Number.isFinite(weightMajor) ? weightMajor : 0;
  }

  private updateLagGauge(
    cursors: Array<{ edge_key: string; app: string; last_sync_at: Date | null }>,
    peerByEdge: Map<string, string>,
    nowMs: number,
  ): void {
    this.lagSeconds.reset();
    for (const cursor of cursors) {
      if (!cursor.last_sync_at) continue;
      const peerLabel = peerByEdge.get(cursor.edge_key.toLowerCase()) ?? cursor.edge_key.slice(0, 12);
      const lag = Math.max(0, (nowMs - cursor.last_sync_at.getTime()) / 1000);
      this.lagSeconds.set({ peer: peerLabel, app: cursor.app }, lag);
    }
  }

  private formatLinkPeerLabel(link: IntercoopLinkDomainEntity): string {
    if (link.peer_account && link.peer_chain_id) {
      return `${link.peer_account.toLowerCase()}@${link.peer_chain_id.slice(0, 8).toLowerCase()}`;
    }
    return this.normalizePeerLabel(link.peer_account ?? link.edge_key ?? 'unknown');
  }

  private normalizePeerLabel(raw: string): string {
    const clean = String(raw || 'unknown').trim().toLowerCase();
    return clean.length > 64 ? clean.slice(0, 64) : clean || 'unknown';
  }
}

export type OptionalIntercoopMetrics = IntercoopMetricsService | null;
export const optionalMetrics = (service?: IntercoopMetricsService | null): OptionalIntercoopMetrics =>
  service ?? null;
