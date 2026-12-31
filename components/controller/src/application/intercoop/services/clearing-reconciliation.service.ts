import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import type { z } from 'zod';
import { NOTIFICATION_PORT, type INotificationPort } from '@coopenomics/innercoop';
import {
  assertNoPersonalData,
  buildObligationJcs,
  canonicalJcs,
  edgeKeyOf,
  GENESIS_LEDGER_HASH,
  INTERCOOP_HOOKS_DISPATCHER,
  IntercoopDocumentFormatVersion,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopObligationDirection,
  nextLedgerHash,
  type EdgeBalanceInfo,
  type FxQuote,
  type GetConversionRateInput,
  type GetEdgeBalanceInput,
  type IIntercoopHooksDispatcher,
  type MoneyAmount,
  type RecordObligationInput,
  type RecordObligationResult,
} from '@coopenomics/intercoop';
import {
  clearingConfirmRequestSchema,
  clearingConfirmResponseSchema,
  clearingReconcileRequestSchema,
  clearingReconcileResponseSchema,
  eosioNameSchema,
  hex64Schema,
  moneyAmountSchema,
  unitCodeSchema,
} from '@coopenomics/intercoop/schemas';
import { Workflows } from '@coopenomics/notifications';
import { IntercoopContract } from 'cooptypes';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import {
  ROLE_ASSIGNMENT_REPOSITORY,
  type RoleAssignmentRepository,
} from '~/domain/access-roles/role-assignment.repository';
import { BLOCKCHAIN_PORT, type BlockchainPort } from '~/domain/common/ports/blockchain.port';
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { IntercoopReconciliationStatus } from '~/domain/intercoop/enums/intercoop.enums';
import {
  INTERCOOP_LINK_CHANGED_EVENT,
  type IntercoopLinkChangedEvent,
} from '~/domain/intercoop/events/intercoop.events';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_LEDGER_ENTRY_REPOSITORY,
  INTERCOOP_RECONCILIATION_REPOSITORY,
  type IntercoopLedgerEntryItem,
  type IntercoopLedgerEntryRepository,
  type IntercoopReconciliationItem,
  type IntercoopReconciliationRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { USER_REPOSITORY, type UserRepository } from '~/domain/user/repositories/user.repository';
import { VAULT_DOMAIN_SERVICE, type VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import { wifPermissions } from '~/domain/vault/types/vault.types';
import {
  mapChainErrorToIntercoopError,
  parseStrictIntercoopPayload,
} from '~/infrastructure/intercoop/crypto/intercoop-chain.util';
import { IntercoopPeerSignatureVerifier } from '~/infrastructure/intercoop/crypto/intercoop-peer-signature.verifier';
import {
  fastSha256Hex,
  normalizeAntelopePublicKey,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import {
  decayApply,
  formatMinorUnitsToDecimal,
  formatMoneyAmountToAsset,
  parseAssetToMinorUnits,
  parseDecimalToMinorUnits,
  parseTimestampMs,
} from '~/infrastructure/intercoop/math/intercoop-clearing-math.util';
import type { AuthenticatedIntercoopPeer } from '../guards/intercoop-auth.guard';
import { DocumentBundleService } from './document-bundle.service';
import {
  IntercoopMetricsService,
  IntercoopVerifyFailureKind,
} from './intercoop-metrics.service';

export type ClearingConfirmResponse = z.infer<typeof clearingConfirmResponseSchema>;
export type ClearingReconcileResponse = z.infer<typeof clearingReconcileResponseSchema>;

export enum IntercoopClearingLimitMode {
  PREPAYMENT = 'prepayment',
  CLEARING = 'clearing',
}

export interface ClearingAppBreakdown {
  app: string;
  count: number;
  outbound_total: string;
  inbound_total: string;
  entries: IntercoopLedgerEntryItem[];
}

export interface ClearingPeriodBreakdown {
  edge_key: string;
  peer_chain_id: string;
  peer_account: string;
  unit: string;
  limit_mode: IntercoopClearingLimitMode;
  open_balance_limit: string;
  from_seq: string;
  to_seq: string;
  ledger_chain_hash: string;
  has_unresolved_mismatch: boolean;
  outbound_total: string;
  inbound_total: string;
  offset_amount: string;
  net_amount: string;
  net_direction: IntercoopObligationDirection | null;
  by_app: ClearingAppBreakdown[];
}

interface PreparedObligation {
  edgeUnit: string;
  formattedDecimal: string;
  assetStr: string;
  nextSeq: bigint;
  expectedChainHash: string;
  isOutbound: boolean;
}

interface ReconcileActContext {
  meta: Record<string, unknown>;
  peer: AuthenticatedIntercoopPeer;
  body: z.infer<typeof clearingReconcileRequestSchema>;
  breakdown: ClearingPeriodBreakdown;
}

export interface InitiateReconciliationInput {
  edgeKey: string;
  periodId: string;
  notifyPeer?: boolean;
}

export interface InitiateReconciliationResult {
  reconciliation: IntercoopReconciliationItem;
  breakdown: ClearingPeriodBreakdown;
  act_doc_hash: string;
  peer_accepted: boolean;
}

export interface FinalizeReconciliationResult {
  reconciliation: IntercoopReconciliationItem;
  edge_key: string;
  period_id: string;
  reconcile_act_hash: string;
  offset_amount: string;
  net_amount: string;
  unit: string;
}

export interface RecordBankSettlementInput {
  edgeKey: string;
  periodId: string;
  direction: IntercoopObligationDirection;
  amount: MoneyAmount;
  settlementReference: string;
}

export interface RecordBankSettlementResult {
  edge_key: string;
  period_id: string;
  settlement_hash: string;
  status: IntercoopReconciliationStatus;
}

export interface TickDecayCronResult {
  ticked: boolean;
  edge_key?: string;
}

const IDENTITY_QUOTE_TTL_MS = 60 * 60 * 1000;
const TICK_DECAY_MIN_INTERVAL_SEC = 12 * 60 * 60;
const DEFAULT_PRECISION = 4;
const ALERT_ROLES = ['chairman', 'accountant'];

/**
 * Движок он-чейн клиринга, пошаговой сверки бегущего хэша `H_n`, двусторонних
 * Актов сверки и учёта банковских погашений Федерации v4.0
 * (FR26–FR32, FR41, NFR7, NFR14).
 */
@Injectable()
export class ClearingReconciliationService {
  constructor(
    @Inject(INTERCOOP_LINK_REPOSITORY) private readonly linkRepo: IntercoopLinkRepository,
    @Inject(INTERCOOP_LEDGER_ENTRY_REPOSITORY)
    private readonly ledgerEntryRepo: IntercoopLedgerEntryRepository,
    @Inject(INTERCOOP_RECONCILIATION_REPOSITORY)
    private readonly reconciliationRepo: IntercoopReconciliationRepository,
    private readonly documentBundleService: DocumentBundleService,
    private readonly httpClient: IntercoopHttpClient,
    @Inject(BLOCKCHAIN_PORT) private readonly blockchain: BlockchainPort,
    @Inject(VAULT_DOMAIN_SERVICE) private readonly vault: VaultDomainService,
    @Inject(USER_REPOSITORY) private readonly userRepo: UserRepository,
    private readonly logger: WinstonLoggerService,
    @Optional()
    @Inject(NOTIFICATION_PORT)
    private readonly notifications: INotificationPort | null = null,
    @Optional()
    @Inject(INTERCOOP_HOOKS_DISPATCHER)
    private readonly hooksDispatcher: IIntercoopHooksDispatcher | null = null,
    @Optional()
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2 | null = null,
    @Optional()
    @Inject(ROLE_ASSIGNMENT_REPOSITORY)
    private readonly roleAssignmentRepo: RoleAssignmentRepository | null = null,
    @Optional()
    @Inject(IntercoopPeerSignatureVerifier)
    private readonly peerSignatureVerifier: IntercoopPeerSignatureVerifier | null = null,
    @Optional()
    @Inject(IntercoopMetricsService)
    private readonly metrics: IntercoopMetricsService | null = null,
  ) {
    this.logger.setContext(ClearingReconciliationService.name);
  }

  /**
   * Записывает встречное обязательство в он-чейн книгу ребра (`intercoop::recordoblg`),
   * сверяет бегущий хэш `H_n` с соседом по `POST /intercoop/clearing/confirm` и при
   * расхождении (`INTERCOOP_LEDGER_HASH_MISMATCH`) немедленно блокирует закрытие периода
   * и уведомляет бухгалтера и председателя (FR26–FR28, NFR7).
   */
  async recordObligation(input: RecordObligationInput): Promise<RecordObligationResult> {
    assertNoPersonalData(input, 'federation.clearing.recordObligation');
    this.validateRecordObligationInput(input);

    const edgeKey = edgeKeyOf(input.peer.chain_id, input.peer.account);
    const opRef = input.op_ref.trim().toLowerCase();
    const docHash = input.doc_hash.trim().toLowerCase();

    const link = await this.requireWritableLink(edgeKey);
    await this.assertNoIntegrityMismatch(edgeKey);
    this.assertAppEnabledOnLink(link, input.app);

    const existing = await this.ledgerEntryRepo.findByEdgeAndOpRef(edgeKey, opRef);
    if (existing) {
      if (!this.obligationMatchesExisting(existing, input, docHash)) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_OP_REF,
          `op_ref ${opRef} is already used for another obligation on edge ${edgeKey}`,
          { retryable: false, params: { edge_key: edgeKey, op_ref: opRef } },
        );
      }
      return { edge_key: edgeKey, seq: existing.seq, ledger_chain_hash: existing.ledger_chain_hash };
    }

    const prepared = this.prepareObligationCalculation(link, input, edgeKey, opRef, docHash);
    await this.commitObligationAndPersist({ link, input, edgeKey, opRef, docHash, prepared });

    return {
      edge_key: edgeKey,
      seq: prepared.nextSeq.toString(),
      ledger_chain_hash: prepared.expectedChainHash,
    };
  }

  private obligationMatchesExisting(
    existing: IntercoopLedgerEntryItem,
    input: RecordObligationInput,
    docHash: string,
  ): boolean {
    if (existing.doc_hash.toLowerCase() !== docHash) return false;
    if (existing.app.toLowerCase() !== input.app.toLowerCase()) return false;
    if (existing.direction !== input.direction) return false;
    const storedMoney = parseAssetToMinorUnits(`${existing.amount} ${existing.unit}`);
    const inputMoney = parseAssetToMinorUnits(
      formatMoneyAmountToAsset(input.amount, storedMoney.precision),
    );
    return storedMoney.unit === inputMoney.unit && storedMoney.minor === inputMoney.minor;
  }

  private prepareObligationCalculation(
    link: IntercoopLinkDomainEntity,
    input: RecordObligationInput,
    edgeKey: string,
    opRef: string,
    docHash: string,
  ) {
    const { limitParsed, outboundParsed, inboundParsed, edgeUnit, precision } =
      this.extractEdgeAssetMeta(link, input.amount.unit);

    this.assertCurrencyMatchesEdge(input.amount.unit, edgeUnit);
    const amountMinor = this.requirePositiveMinorAmount(input.amount.amount, precision, 'Obligation amount must be positive');

    const isOutbound = input.direction === IntercoopObligationDirection.OUTBOUND;
    this.assertEdgeLimitNotExceeded({
      edgeKey,
      edgeUnit,
      precision,
      limitRaw: link.open_balance_limit,
      limitMinor: limitParsed.minor,
      outboundMinor: outboundParsed.minor + (isOutbound ? amountMinor : 0n),
      inboundMinor: inboundParsed.minor + (isOutbound ? 0n : amountMinor),
    });

    const nextSeq = BigInt(link.ledger_seq ?? '0') + 1n;
    const assetStr = formatMoneyAmountToAsset({ amount: input.amount.amount, unit: edgeUnit }, precision);
    const expectedChainHash = this.computeExpectedObligationHash({
      prevHash: (link.ledger_chain_hash || GENESIS_LEDGER_HASH).toLowerCase(),
      amountAsset: assetStr,
      app: input.app,
      direction: input.direction,
      peerChainId: link.peer_chain_id ?? input.peer.chain_id,
      peerAccount: link.peer_account ?? input.peer.account,
      docHash,
      opRef,
      seq: nextSeq,
    });

    return {
      edgeUnit,
      formattedDecimal: formatMinorUnitsToDecimal(amountMinor, precision),
      assetStr,
      nextSeq,
      expectedChainHash,
      isOutbound,
    };
  }

  private extractEdgeAssetMeta(link: IntercoopLinkDomainEntity, fallbackUnit: string) {
    const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
    const outboundParsed = parseAssetToMinorUnits(link.outbound_balance);
    const inboundParsed = parseAssetToMinorUnits(link.inbound_balance);
    const edgeUnit =
      limitParsed.unit || outboundParsed.unit || inboundParsed.unit || fallbackUnit.toUpperCase();
    const precision = limitParsed.unit ? limitParsed.precision : DEFAULT_PRECISION;
    return { limitParsed, outboundParsed, inboundParsed, edgeUnit, precision };
  }

  private async commitObligationAndPersist(params: {
    link: IntercoopLinkDomainEntity;
    input: RecordObligationInput;
    edgeKey: string;
    opRef: string;
    docHash: string;
    prepared: PreparedObligation;
  }): Promise<void> {
    const { link, input, edgeKey, opRef, docHash, prepared } = params;
    const trxId = await this.submitObligationWithMismatchGuard(params);
    await this.persistSubmittedObligation({ input, edgeKey, opRef, docHash, prepared, trxId });
    await this.verifyRunningHashWithPeer({
      link,
      seq: prepared.nextSeq,
      expectedChainHash: prepared.expectedChainHash,
      opRef,
      docHash,
      amount: { amount: prepared.formattedDecimal, unit: prepared.edgeUnit },
      localDirection: input.direction,
      app: input.app,
    });
  }

  private async submitObligationWithMismatchGuard(params: {
    link: IntercoopLinkDomainEntity;
    input: RecordObligationInput;
    edgeKey: string;
    opRef: string;
    docHash: string;
    prepared: PreparedObligation;
  }): Promise<string | null> {
    const { link, input, edgeKey, opRef, docHash, prepared } = params;
    try {
      return await this.submitRecordOblg({
        edge_key: edgeKey,
        direction: prepared.isOutbound
          ? IntercoopContract.ObligationDirection.OUTBOUND
          : IntercoopContract.ObligationDirection.INBOUND,
        app: input.app,
        amount: prepared.assetStr,
        op_ref: opRef,
        doc_hash: docHash,
        seq: prepared.nextSeq.toString(),
        self_chain_id: config.blockchain.id.toLowerCase(),
        expected_chain_hash: prepared.expectedChainHash,
      });
    } catch (error: unknown) {
      if (this.isLedgerHashMismatchError(error)) {
        await this.safeRegisterChainHashMismatch(
          link,
          prepared.nextSeq,
          (link.ledger_chain_hash || GENESIS_LEDGER_HASH).toLowerCase(),
          prepared.expectedChainHash,
        );
      }
      throw error;
    }
  }

  private async persistSubmittedObligation(params: {
    input: RecordObligationInput;
    edgeKey: string;
    opRef: string;
    docHash: string;
    prepared: PreparedObligation;
    trxId: string | null;
  }): Promise<void> {
    const { input, edgeKey, opRef, docHash, prepared, trxId } = params;
    await this.ledgerEntryRepo.insertIfNotExists({
      edge_key: edgeKey,
      seq: prepared.nextSeq.toString(),
      direction: input.direction,
      app: input.app,
      amount: prepared.formattedDecimal,
      unit: prepared.edgeUnit,
      op_ref: opRef,
      doc_hash: docHash,
      ledger_chain_hash: prepared.expectedChainHash,
      reconcile_period_id: null,
      block_num: null,
      trx_id: trxId,
    });
  }

  private assertCurrencyMatchesEdge(actualUnit: string, expectedUnit: string): void {
    if (actualUnit.trim().toUpperCase() !== expectedUnit) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_CURRENCY_MISMATCH,
        `Currency ${actualUnit} does not match edge currency ${expectedUnit}`,
        { retryable: false, params: { expected: expectedUnit, actual: actualUnit } },
      );
    }
  }

  private requirePositiveMinorAmount(rawAmount: string, precision: number, message: string): bigint {
    const minor = parseDecimalToMinorUnits(rawAmount, precision);
    if (minor <= 0n) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT, message, { retryable: false });
    }
    return minor;
  }

  private assertEdgeLimitNotExceeded(params: {
    edgeKey: string;
    edgeUnit: string;
    precision: number;
    limitRaw: string | undefined;
    limitMinor: bigint;
    outboundMinor: bigint;
    inboundMinor: bigint;
  }): void {
    const netAbs =
      params.outboundMinor >= params.inboundMinor
        ? params.outboundMinor - params.inboundMinor
        : params.inboundMinor - params.outboundMinor;
    if (netAbs <= params.limitMinor) return;

    const projected = `${formatMinorUnitsToDecimal(netAbs, params.precision)} ${params.edgeUnit}`;
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_EDGE_LIMIT_EXCEEDED,
      params.limitMinor === 0n
        ? 'Edge operates in prepayment mode (open_balance_limit = 0): open net balance is forbidden'
        : `Open net balance ${projected} exceeds edge limit ${params.limitRaw}`,
      { retryable: false, params: { edge_key: params.edgeKey, limit: params.limitRaw, projected_net: projected } },
    );
  }

  /**
   * Клиринговое финансирование главного паевого кошелька партнёра (`intercoop::fundclearing`)
   * в режиме лимита `> 0` (`o.ico.fund` → `w.wal.share` + учёт в `w.ico.clear`).
   * В режиме лимита `0` (предоплата на `w.wal.share`) запрещено правилом контракта.
   */
  async fundClearing(input: {
    edgeKey: string;
    amount: MoneyAmount;
    processHash: string;
  }): Promise<{ edge_key: string; amount: string; process_hash: string }> {
    assertNoPersonalData(input, 'clearing.fundClearing');
    const edgeKey = this.normalizeHex64(input.edgeKey, IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND, 'edgeKey');
    const processHash = this.normalizeHex64(input.processHash, IntercoopErrorCode.INTERCOOP_INVALID_OP_REF, 'processHash');
    const link = await this.requireLink(edgeKey);
    await this.assertNoIntegrityMismatch(edgeKey);

    if (link.status !== IntercoopLinkStatus.ACTIVE) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LINK_NOT_ACTIVE,
        `fundclearing requires ACTIVE link (current: ${link.status})`,
        { retryable: false, params: { status: link.status } },
      );
    }

    const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
    if (limitParsed.minor <= 0n) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_EDGE_LIMIT_EXCEEDED,
        'Prepayment mode (open_balance_limit = 0): use regular prepayment on w.wal.share instead of fundclearing',
        { retryable: false, params: { edge_key: edgeKey } },
      );
    }

    const edgeUnit = limitParsed.unit || input.amount.unit.toUpperCase();
    if (input.amount.unit.trim().toUpperCase() !== edgeUnit) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_CURRENCY_MISMATCH,
        `Funding currency ${input.amount.unit} does not match edge currency ${edgeUnit}`,
        { retryable: false },
      );
    }

    const amountMinor = parseDecimalToMinorUnits(input.amount.amount, limitParsed.precision);
    if (amountMinor <= 0n) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT,
        'Funding amount must be positive',
        { retryable: false },
      );
    }
    if (amountMinor > limitParsed.minor) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_EDGE_LIMIT_EXCEEDED,
        'Funding amount exceeds edge open_balance_limit',
        { retryable: false },
      );
    }

    const assetStr = formatMoneyAmountToAsset({ amount: input.amount.amount, unit: edgeUnit }, limitParsed.precision);
    await this.transactIntercoopAction(IntercoopContract.Actions.FundClearing.actionName, {
      coopname: config.coopname,
      edge_key: edgeKey,
      amount: assetStr,
      process_hash: processHash,
    } satisfies IntercoopContract.Actions.FundClearing.IFundClearing);

    return { edge_key: edgeKey, amount: assetStr, process_hash: processHash };
  }

  /** Читает агрегированный он-чейн баланс, доступный лимит и затухший вес `W_clear` ребра. */
  async getEdgeBalance(input: GetEdgeBalanceInput, nowMs = Date.now()): Promise<EdgeBalanceInfo> {
    const edgeKey = edgeKeyOf(input.peer.chain_id, input.peer.account);
    const link = await this.requireLink(edgeKey);
    const metrics = this.resolveEdgeBalanceMetrics(link, nowMs);

    return {
      edge_key: edgeKey,
      peer: {
        chain_id: (link.peer_chain_id ?? input.peer.chain_id).toLowerCase(),
        account: (link.peer_account ?? input.peer.account).toLowerCase(),
      },
      outbound_balance: { amount: metrics.outbound, unit: metrics.unit },
      inbound_balance: { amount: metrics.inbound, unit: metrics.unit },
      open_balance_limit: { amount: metrics.limit, unit: metrics.unit },
      available_outbound_limit: { amount: metrics.available, unit: metrics.unit },
      decayed_clearing_vol: metrics.currentWeight.toString(),
      ledger_seq: String(link.ledger_seq ?? '0'),
      ledger_chain_hash: (link.ledger_chain_hash || GENESIS_LEDGER_HASH).toLowerCase(),
    };
  }

  private resolveEdgeBalanceMetrics(link: IntercoopLinkDomainEntity, nowMs: number) {
    const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
    const outboundParsed = parseAssetToMinorUnits(link.outbound_balance);
    const inboundParsed = parseAssetToMinorUnits(link.inbound_balance);
    const unit = limitParsed.unit || outboundParsed.unit || inboundParsed.unit || 'RUB';
    const precision = limitParsed.unit ? limitParsed.precision : DEFAULT_PRECISION;

    const rawAvailable = limitParsed.minor + inboundParsed.minor - outboundParsed.minor;
    const availableMinor = rawAvailable > 0n ? rawAvailable : 0n;

    const halfLifeSec = BigInt(config.intercoop.clearing_half_life_days) * 86_400n;
    const updatedMs = parseTimestampMs(link.decay_updated_at);
    const dtSec = updatedMs !== null && nowMs > updatedMs ? BigInt(Math.floor((nowMs - updatedMs) / 1000)) : 0n;
    const currentWeight = decayApply(BigInt(link.decayed_clearing_vol ?? '0'), dtSec, halfLifeSec);

    return {
      unit,
      outbound: formatMinorUnitsToDecimal(outboundParsed.minor, precision),
      inbound: formatMinorUnitsToDecimal(inboundParsed.minor, precision),
      limit: formatMinorUnitsToDecimal(limitParsed.minor, precision),
      available: formatMinorUnitsToDecimal(availableMinor, precision),
      currentWeight,
    };
  }

  /**
   * Получить котировку конвертации валют (FR41).
   * На Фазе 1 возвращает `1:1` (`oracle_source: 'identity'`) при совпадении валют;
   * структура `FxQuote` готова к подключению `fxoracle` в Фазе 2 без смены v1.
   */
  async getConversionRate(input: GetConversionRateInput, nowMs = Date.now()): Promise<FxQuote> {
    const fromParsed = unitCodeSchema.safeParse(String(input?.from_unit ?? '').trim().toUpperCase());
    const toParsed = unitCodeSchema.safeParse(String(input?.to_unit ?? '').trim().toUpperCase());
    if (!fromParsed.success || !toParsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_CURRENCY_MISMATCH,
        `Invalid currency units: from="${input?.from_unit}", to="${input?.to_unit}"`,
        { retryable: false },
      );
    }

    if (fromParsed.data !== toParsed.data) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_CURRENCY_MISMATCH,
        `Cross-currency conversion (${fromParsed.data} -> ${toParsed.data}) requires Phase 2 fxoracle`,
        { retryable: false, params: { from_unit: fromParsed.data, to_unit: toParsed.data } },
      );
    }

    return {
      from_unit: fromParsed.data,
      to_unit: toParsed.data,
      rate: '1',
      quoted_at: new Date(nowMs).toISOString(),
      valid_until: new Date(nowMs + IDENTITY_QUOTE_TTL_MS).toISOString(),
      oracle_source: 'identity',
    };
  }

  /**
   * Входящая пошаговая сверка бегущего хэша `H_n` (`POST /intercoop/clearing/confirm`, FR28, NFR7).
   */
  async handleClearingConfirm(
    peer: AuthenticatedIntercoopPeer,
    rawBody: unknown,
  ): Promise<ClearingConfirmResponse> {
    const body = parseStrictIntercoopPayload(
      clearingConfirmRequestSchema,
      rawBody,
      'POST /intercoop/clearing/confirm',
    );
    this.assertEdgeKeyMatchesPeer(peer, body.edge_key);

    const link = await this.requireWritableLink(peer.edge_key);
    const incomingSeq = BigInt(body.seq);
    if (incomingSeq <= 0n) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LEDGER_SEQ_MISMATCH,
        `Invalid ledger seq ${body.seq}: obligation sequence starts at 1`,
        { retryable: false },
      );
    }
    const incomingHash = body.ledger_chain_hash.toLowerCase();

    const resolved = await this.resolveLocalHashForConfirm(link, body, incomingSeq);
    const localHash = resolved.localHash;
    const matched = !resolved.payloadMismatch && localHash === incomingHash;

    if (!matched) {
      await this.registerIntegrityMismatch(link, incomingSeq, localHash, incomingHash);
    }

    return clearingConfirmResponseSchema.parse({
      edge_key: peer.edge_key,
      seq: body.seq,
      ledger_chain_hash: localHash,
      matched,
    });
  }

  /**
   * Построчная расшифровка периода с детализацией по приложениям и ссылками на `doc_hash` (FR30).
   */
  async getPeriodBreakdown(edgeKeyRaw: string, periodId?: string | null): Promise<ClearingPeriodBreakdown> {
    const edgeKey = this.normalizeHex64(edgeKeyRaw, IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND, 'edgeKey');
    const link = await this.requireLink(edgeKey);
    const [entries, hasMismatch] = await Promise.all([
      this.ledgerEntryRepo.findByEdge(edgeKey, periodId === undefined ? null : periodId),
      this.reconciliationRepo.hasUnresolvedMismatch(edgeKey),
    ]);

    const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
    const unit = limitParsed.unit || entries[0]?.unit || 'RUB';
    const precision = limitParsed.unit ? limitParsed.precision : DEFAULT_PRECISION;
    const agg = this.aggregatePeriodEntries(entries, precision);

    return {
      edge_key: edgeKey,
      peer_chain_id: (link.peer_chain_id ?? '').toLowerCase(),
      peer_account: (link.peer_account ?? '').toLowerCase(),
      unit,
      limit_mode:
        limitParsed.minor === 0n
          ? IntercoopClearingLimitMode.PREPAYMENT
          : IntercoopClearingLimitMode.CLEARING,
      open_balance_limit: formatMinorUnitsToDecimal(limitParsed.minor, precision),
      from_seq: agg.fromSeq.toString(),
      to_seq: agg.toSeq.toString(),
      ledger_chain_hash: (link.ledger_chain_hash || GENESIS_LEDGER_HASH).toLowerCase(),
      has_unresolved_mismatch: hasMismatch,
      outbound_total: agg.outboundTotal,
      inbound_total: agg.inboundTotal,
      offset_amount: agg.offsetAmount,
      net_amount: agg.netAmount,
      net_direction: agg.netDirection,
      by_app: agg.byApp,
    };
  }

  private aggregatePeriodEntries(entries: IntercoopLedgerEntryItem[], precision: number) {
    const state = {
      outbound: 0n,
      inbound: 0n,
      fromSeq: 0n,
      toSeq: 0n,
      appMap: new Map<string, { outbound: bigint; inbound: bigint; entries: IntercoopLedgerEntryItem[] }>(),
    };

    for (const entry of entries) {
      this.accumulatePeriodEntry(state, entry, precision);
    }

    const offsetMinor = state.outbound <= state.inbound ? state.outbound : state.inbound;
    const netMinor =
      state.outbound >= state.inbound ? state.outbound - state.inbound : state.inbound - state.outbound;

    return {
      fromSeq: state.fromSeq,
      toSeq: state.toSeq,
      outboundTotal: formatMinorUnitsToDecimal(state.outbound, precision),
      inboundTotal: formatMinorUnitsToDecimal(state.inbound, precision),
      offsetAmount: formatMinorUnitsToDecimal(offsetMinor, precision),
      netAmount: formatMinorUnitsToDecimal(netMinor, precision),
      netDirection: this.resolveNetDirection(state.outbound, state.inbound),
      byApp: this.formatAppBreakdownList(state.appMap, precision),
    };
  }

  private accumulatePeriodEntry(
    state: {
      outbound: bigint;
      inbound: bigint;
      fromSeq: bigint;
      toSeq: bigint;
      appMap: Map<string, { outbound: bigint; inbound: bigint; entries: IntercoopLedgerEntryItem[] }>;
    },
    entry: IntercoopLedgerEntryItem,
    precision: number,
  ): void {
    const seq = BigInt(entry.seq);
    if (state.fromSeq === 0n || seq < state.fromSeq) state.fromSeq = seq;
    if (seq > state.toSeq) state.toSeq = seq;

    const minor = parseDecimalToMinorUnits(entry.amount, precision);
    const bucket = state.appMap.get(entry.app) ?? { outbound: 0n, inbound: 0n, entries: [] };
    if (entry.direction === IntercoopObligationDirection.OUTBOUND) {
      state.outbound += minor;
      bucket.outbound += minor;
    } else {
      state.inbound += minor;
      bucket.inbound += minor;
    }
    bucket.entries.push(entry);
    state.appMap.set(entry.app, bucket);
  }

  private formatAppBreakdownList(
    appMap: Map<string, { outbound: bigint; inbound: bigint; entries: IntercoopLedgerEntryItem[] }>,
    precision: number,
  ): ClearingAppBreakdown[] {
    return [...appMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([app, data]) => ({
        app,
        count: data.entries.length,
        outbound_total: formatMinorUnitsToDecimal(data.outbound, precision),
        inbound_total: formatMinorUnitsToDecimal(data.inbound, precision),
        entries: data.entries,
      }));
  }

  private resolveNetDirection(outbound: bigint, inbound: bigint): IntercoopObligationDirection | null {
    if (outbound === inbound) return null;
    return outbound > inbound ? IntercoopObligationDirection.OUTBOUND : IntercoopObligationDirection.INBOUND;
  }

  private assertPeriodNotClosed(
    period: IntercoopReconciliationItem | null,
    periodId: string,
  ): void {
    if (!period) return;
    const closedStatuses: IntercoopReconciliationStatus[] = [
      IntercoopReconciliationStatus.RECONCILED,
      IntercoopReconciliationStatus.SETTLED,
      IntercoopReconciliationStatus.MISMATCH,
    ];
    if (closedStatuses.includes(period.status)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Period "${periodId}" is already closed or blocked (status ${period.status})`,
        { retryable: false },
      );
    }
  }

  /**
   * Инициирует закрытие расчётного периода (FR31):
   * 1. Проверяет отсутствие `INTERCOOP_LEDGER_HASH_MISMATCH` (блокирует закрытие при расхождении, NFR7).
   * 2. Формирует единый двусторонний Акт сверки и документ зачёта (для лимита `0` — с отражением
   *    режима предоплаты на `w.wal.share`), сохраняет бессрочно и подписывает ключом кооператива.
   * 3. Отправляет партнёру `POST /intercoop/clearing/reconcile` для двустороннего подписания.
   */
  async initiatePeriodReconciliation(
    input: InitiateReconciliationInput,
  ): Promise<InitiateReconciliationResult> {
    const edgeKey = this.normalizeHex64(input.edgeKey, IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND, 'edgeKey');
    const link = await this.requireWritableLink(edgeKey);
    await this.assertNoIntegrityMismatch(edgeKey);
    const existingPeriod = await this.reconciliationRepo.findByEdgeAndPeriod(edgeKey, input.periodId);
    this.assertPeriodNotClosed(existingPeriod, input.periodId);

    const breakdown = await this.getPeriodBreakdown(edgeKey, null);
    const actDocHash = await this.generateAndSignReconciliationAct(edgeKey, input.periodId, breakdown);

    const reconciliation = await this.reconciliationRepo.upsertPeriod({
      edge_key: edgeKey,
      period_id: input.periodId,
      status: IntercoopReconciliationStatus.PENDING_SIGN,
      from_seq: breakdown.from_seq,
      to_seq: breakdown.to_seq,
      expected_ledger_hash: breakdown.ledger_chain_hash,
      reconcile_act_hash: actDocHash,
      outbound_total: breakdown.outbound_total,
      inbound_total: breakdown.inbound_total,
      net_amount: breakdown.net_amount,
      unit: breakdown.unit,
      settlement_reference: null,
      settled_at: null,
    });

    const peerAccepted =
      input.notifyPeer === false
        ? false
        : await this.sendReconcileProposalToPeer(link, input.periodId, breakdown, actDocHash);

    return { reconciliation, breakdown, act_doc_hash: actDocHash, peer_accepted: peerAccepted };
  }

  private async generateAndSignReconciliationAct(
    edgeKey: string,
    periodId: string,
    breakdown: ClearingPeriodBreakdown,
  ): Promise<string> {
    const actHtml = this.renderReconciliationActHtml(periodId, breakdown);
    // i18n-ignore: заголовок юридического шаблона двустороннего Акта сверки (Фаза 1)
    const title = `Акт сверки и зачёта обязательств по федеративному ребру (${periodId})`;
    const actMeta = {
      title,
      registry_id: 0,
      period_id: periodId,
      edge_key: edgeKey,
      coopname: config.coopname,
      peer_account: breakdown.peer_account,
      peer_chain_id: breakdown.peer_chain_id,
      limit_mode: breakdown.limit_mode,
      from_seq: breakdown.from_seq,
      to_seq: breakdown.to_seq,
      expected_ledger_hash: breakdown.ledger_chain_hash,
      outbound_total: breakdown.outbound_total,
      inbound_total: breakdown.inbound_total,
      offset_amount: breakdown.offset_amount,
      net_amount: breakdown.net_amount,
      unit: breakdown.unit,
      apps: breakdown.by_app.map((item) => item.app),
    };

    const storedAct = await this.documentBundleService.storeIntercoopDocument({
      html: actHtml,
      meta: actMeta,
      formatVersion: IntercoopDocumentFormatVersion.V2,
      fullTitle: title,
    });

    await this.documentBundleService.countersignAsCoop(storedAct.doc_hash, {
      meta: { role: 'reconciliation_initiator', period_id: periodId },
    });
    return storedAct.doc_hash;
  }

  private async sendReconcileProposalToPeer(
    link: IntercoopLinkDomainEntity,
    periodId: string,
    breakdown: ClearingPeriodBreakdown,
    actDocHash: string,
  ): Promise<boolean> {
    if (!link.endpoint_url || !link.peer_chain_id || !link.peer_account) return false;
    const mirrorEdgeKey = edgeKeyOf(config.blockchain.id, config.coopname);
    let response: ClearingReconcileResponse;
    try {
      response = await this.httpClient.requestJson<ClearingReconcileResponse>({
        baseUrl: link.endpoint_url,
        path: '/intercoop/clearing/reconcile',
        method: 'POST',
        body: clearingReconcileRequestSchema.parse({
          edge_key: mirrorEdgeKey,
          period_id: periodId,
          expected_ledger_hash: breakdown.ledger_chain_hash,
          reconcile_act_hash: actDocHash,
          net_amount: { amount: breakdown.net_amount, unit: breakdown.unit },
        }),
      });
    } catch (error: unknown) {
      await this.handlePeerReconcileError(error, link, breakdown.ledger_chain_hash);
      throw error;
    }

    if (!response.accepted) return false;
    await this.documentBundleService.fetchFromPeer(
      {
        chain_id: link.peer_chain_id,
        account: link.peer_account,
        endpoint_url: link.endpoint_url,
      },
      actDocHash,
    );
    return true;
  }

  private async handlePeerReconcileError(
    error: unknown,
    link: IntercoopLinkDomainEntity,
    localHash: string,
  ): Promise<void> {
    if (error instanceof IntercoopError && error.code === IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH) {
      await this.registerIntegrityMismatch(
        link,
        BigInt(link.ledger_seq ?? '0'),
        localHash,
        String(error.params?.local_hash ?? 'unknown'),
      );
    }
  }

  /**
   * Входящее предложение закрытия периода от партнёра (`POST /intercoop/clearing/reconcile`, FR31, NFR7):
   * сверяет `expected_ledger_hash` с локальным `H_n` (при расхождении регистрирует `MISMATCH` и
   * блокирует закрытие), загружает Акт сверки через `fetchFromPeer`, удостоверяет его подписью
   * кооператива (`countersignAsCoop`) и фиксирует локальную запись периода.
   */
  async handleClearingReconcile(
    peer: AuthenticatedIntercoopPeer,
    rawBody: unknown,
  ): Promise<ClearingReconcileResponse> {
    const body = parseStrictIntercoopPayload(
      clearingReconcileRequestSchema,
      rawBody,
      'POST /intercoop/clearing/reconcile',
    );
    this.assertEdgeKeyMatchesPeer(peer, body.edge_key);

    const link = await this.requireWritableLink(peer.edge_key);
    await this.assertNoIntegrityMismatch(peer.edge_key);
    const localHash = await this.assertReconcileHashMatches(link, body.expected_ledger_hash);
    const existingPeriod = await this.reconciliationRepo.findByEdgeAndPeriod(peer.edge_key, body.period_id);
    this.assertPeriodNotClosed(existingPeriod, body.period_id);

    const breakdown = await this.getPeriodBreakdown(peer.edge_key, null);
    const actHash = body.reconcile_act_hash.toLowerCase();
    await this.fetchAndValidateReconcileAct({ peer, link, localHash, body, breakdown });
    await this.documentBundleService.countersignAsCoop(actHash, {
      expected_signers: [peer.account],
      meta: { role: 'reconciliation_counterparty', period_id: body.period_id },
    });

    await this.reconciliationRepo.upsertPeriod({
      edge_key: peer.edge_key,
      period_id: body.period_id,
      status: IntercoopReconciliationStatus.PENDING_SIGN,
      from_seq: breakdown.from_seq,
      to_seq: breakdown.to_seq,
      expected_ledger_hash: localHash,
      reconcile_act_hash: actHash,
      outbound_total: breakdown.outbound_total,
      inbound_total: breakdown.inbound_total,
      net_amount: breakdown.net_amount,
      unit: breakdown.unit,
      settlement_reference: body.settlement_reference ?? null,
      settled_at: null,
    });

    return clearingReconcileResponseSchema.parse({
      edge_key: peer.edge_key,
      period_id: body.period_id,
      reconcile_act_hash: actHash,
      accepted: true,
    });
  }

  private async fetchAndValidateReconcileAct(params: {
    peer: AuthenticatedIntercoopPeer;
    link: IntercoopLinkDomainEntity;
    localHash: string;
    body: z.infer<typeof clearingReconcileRequestSchema>;
    breakdown: ClearingPeriodBreakdown;
  }): Promise<void> {
    const { peer, link, localHash, body, breakdown } = params;
    const actHash = body.reconcile_act_hash.toLowerCase();
    const fetched = await this.documentBundleService.fetchFromPeer(
      {
        chain_id: peer.chain_id,
        account: peer.account,
        ...(link.endpoint_url ? { endpoint_url: link.endpoint_url } : {}),
      },
      actHash,
    );
    const meta =
      fetched.meta && typeof fetched.meta === 'object' && !Array.isArray(fetched.meta)
        ? (fetched.meta as Record<string, unknown>)
        : {};
    this.assertReconcileActMeta({ meta, peer, link, localHash, body, breakdown });
    await this.verifyPeerActSignerKeys({
      chainId: peer.chain_id,
      account: peer.account,
      signatures: fetched.signatures,
      authenticatedPublicKey: peer.public_key,
      rpcUrlHint: link.peer_rpc_url ?? undefined,
    });
  }

  private async verifyPeerActSignerKeys(params: {
    chainId: string;
    account: string;
    signatures: Array<Record<string, unknown>>;
    authenticatedPublicKey?: string;
    rpcUrlHint?: string;
  }): Promise<void> {
    const targetAccount = params.account.trim().toLowerCase();
    const peerSigs = params.signatures.filter(
      (sig) => String(sig.signer ?? '').trim().toLowerCase() === targetAccount,
    );
    if (peerSigs.length === 0) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Reconcile act is missing signature from peer "${targetAccount}"`,
        { retryable: false },
      );
    }
    for (const sig of peerSigs) {
      await this.verifySinglePeerSignerKey(String(sig.public_key ?? ''), params);
    }
  }

  private async verifySinglePeerSignerKey(
    publicKey: string,
    params: {
      chainId: string;
      account: string;
      authenticatedPublicKey?: string;
      rpcUrlHint?: string;
    },
  ): Promise<void> {
    if (this.peerSignatureVerifier) {
      await this.peerSignatureVerifier.verifyPeerPublicKey({
        chainId: params.chainId,
        account: params.account,
        publicKey,
        authenticatedPublicKey: params.authenticatedPublicKey,
        rpcUrlHint: params.rpcUrlHint,
      });
      return;
    }
    if (!params.authenticatedPublicKey) return;
    let matches = false;
    try {
      matches = normalizeAntelopePublicKey(publicKey) === normalizeAntelopePublicKey(params.authenticatedPublicKey);
    } catch {
      matches = false;
    }
    if (!matches) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Reconcile act signer key does not match authenticated peer "${params.account}"`,
        { retryable: false },
      );
    }
  }

  private assertReconcileActMeta(
    params: ReconcileActContext & { link: IntercoopLinkDomainEntity; localHash: string },
  ): void {
    const { meta, peer, link, localHash, body, breakdown } = params;
    this.assertReconcileActIdentity({ meta, peer, body, breakdown, localHash });
    this.assertReconcileActCurrency({ meta, peer, body, breakdown });
    const precision = this.resolveEdgePrecision(link);
    const totals = this.readReconcileActTotals({ meta, peer, body, breakdown }, precision);
    const computedNet = totals.outbound >= totals.inbound
      ? totals.outbound - totals.inbound
      : totals.inbound - totals.outbound;
    const computedOffset = totals.outbound <= totals.inbound ? totals.outbound : totals.inbound;
    if (computedNet !== totals.net) this.rejectReconcileAct('net_amount inconsistent with totals', { peer, body });
    if (computedOffset !== totals.offset) this.rejectReconcileAct('offset_amount inconsistent with totals', { peer, body });
    const bodyNet = parseDecimalToMinorUnits(body.net_amount.amount, precision);
    if (totals.net !== bodyNet) this.rejectReconcileAct('net_amount mismatch with request', { peer, body });

    // На встречной стороне направления зеркальны: исходящие инициатора = входящие получателя.
    const localOut = parseDecimalToMinorUnits(breakdown.outbound_total, precision);
    const localIn = parseDecimalToMinorUnits(breakdown.inbound_total, precision);
    if (localOut !== totals.inbound || localIn !== totals.outbound) {
      this.rejectReconcileAct('totals do not match local ledger breakdown', { peer, body });
    }
    if (parseDecimalToMinorUnits(breakdown.net_amount, precision) !== totals.net) {
      this.rejectReconcileAct('net amount does not match local ledger breakdown', { peer, body });
    }
  }

  private assertReconcileActIdentity(
    params: ReconcileActContext & { localHash: string },
  ): void {
    const { meta, peer, body, breakdown, localHash } = params;
    const expectedEdgeKey = edgeKeyOf(config.blockchain.id, config.coopname).toLowerCase();
    const checks: Array<[string, string, string]> = [
      [this.normalizeMetaText(meta.period_id), body.period_id, 'period_id mismatch'],
      [this.normalizeMetaText(meta.edge_key).toLowerCase(), expectedEdgeKey, 'edge_key mismatch'],
      [this.normalizeMetaText(meta.coopname).toLowerCase(), peer.account.trim().toLowerCase(), 'coopname mismatch'],
      [this.normalizeMetaText(meta.peer_account).toLowerCase(), config.coopname.toLowerCase(), 'peer_account mismatch'],
      [this.normalizeMetaText(meta.peer_chain_id).toLowerCase(), config.blockchain.id.toLowerCase(), 'peer_chain_id mismatch'],
      [this.normalizeMetaText(meta.expected_ledger_hash).toLowerCase(), localHash.toLowerCase(), 'expected_ledger_hash mismatch'],
      [this.normalizeMetaText(meta.from_seq), breakdown.from_seq, 'from_seq mismatch'],
      [this.normalizeMetaText(meta.to_seq), breakdown.to_seq, 'to_seq mismatch'],
    ];
    for (const [actual, expected, detail] of checks) {
      if (actual !== expected) this.rejectReconcileAct(detail, { peer, body });
    }
  }

  private assertReconcileActCurrency(params: ReconcileActContext): void {
    const { meta, peer, body, breakdown } = params;
    const metaUnit = this.normalizeMetaText(meta.unit).toUpperCase();
    const bodyUnit = body.net_amount.unit.trim().toUpperCase();
    if (!metaUnit || metaUnit !== bodyUnit || metaUnit !== breakdown.unit.toUpperCase()) {
      this.rejectReconcileAct('currency unit mismatch', { peer, body });
    }
  }

  private readReconcileActTotals(
    ctx: ReconcileActContext,
    precision: number,
  ): { outbound: bigint; inbound: bigint; net: bigint; offset: bigint } {
    return {
      outbound: this.readReconcileDecimal(ctx.meta.outbound_total, 'outbound_total', precision, ctx),
      inbound: this.readReconcileDecimal(ctx.meta.inbound_total, 'inbound_total', precision, ctx),
      net: this.readReconcileDecimal(ctx.meta.net_amount, 'net_amount', precision, ctx),
      offset: this.readReconcileDecimal(ctx.meta.offset_amount, 'offset_amount', precision, ctx),
    };
  }

  private readReconcileDecimal(
    raw: unknown,
    field: string,
    precision: number,
    ctx: ReconcileActContext,
  ): bigint {
    const text = this.normalizeMetaText(raw);
    if (!/^\d+(?:\.\d+)?$/.test(text)) {
      this.rejectReconcileAct(`invalid ${field}`, ctx);
    }
    return parseDecimalToMinorUnits(text, precision);
  }

  private rejectReconcileAct(
    detail: string,
    ctx: { peer: AuthenticatedIntercoopPeer; body: z.infer<typeof clearingReconcileRequestSchema> },
  ): never {
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
      `Reconcile act semantic verification failed: ${detail}`,
      { retryable: false, params: { edge_key: ctx.peer.edge_key, period_id: ctx.body.period_id } },
    );
  }

  private normalizeMetaText(value: unknown): string {
    if (value === undefined || value === null) return '';
    return String(value).trim();
  }

  private async assertReconcileHashMatches(
    link: IntercoopLinkDomainEntity,
    expectedRaw: string,
  ): Promise<string> {
    const localHash = (link.ledger_chain_hash || GENESIS_LEDGER_HASH).toLowerCase();
    const expectedHash = expectedRaw.toLowerCase();
    if (localHash !== expectedHash) {
      await this.registerIntegrityMismatch(link, BigInt(link.ledger_seq ?? '0'), localHash, expectedHash);
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
        `Reconciliation blocked: ledger hash mismatch (local=${localHash}, expected=${expectedHash})`,
        {
          retryable: false,
          params: { edge_key: link.edge_key, local_hash: localHash, peer_hash: expectedHash },
        },
      );
    }
    return localHash;
  }

  /**
   * Фиксирует двусторонне подписанный Акт сверки в смарт-контракте `intercoop::reconcile`,
   * привязывает записи `intercoop_ledger_entries` к периоду и рассылает хук
   * `onClearingEvent('periodClosed')` подключённым приложениям (FR31, FR38, NFR7).
   */
  async finalizePeriodReconciliation(input: {
    edgeKey: string;
    periodId: string;
  }): Promise<FinalizeReconciliationResult> {
    const edgeKey = this.normalizeHex64(input.edgeKey, IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND, 'edgeKey');
    const link = await this.requireWritableLink(edgeKey);
    await this.assertNoIntegrityMismatch(edgeKey);

    const period = await this.requireReconciliationWithAct(edgeKey, input.periodId);
    if (period.status !== IntercoopReconciliationStatus.PENDING_SIGN) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Period "${input.periodId}" cannot be finalized from status ${period.status}`,
        { retryable: false },
      );
    }
    const currentHash = await this.assertReconcileHashMatches(link, period.expected_ledger_hash);

    const requiredSigners = [config.coopname, link.peer_account].filter(Boolean) as string[];
    const chainDoc = await this.documentBundleService.buildChainDocumentForContract(
      period.reconcile_act_hash as string,
      requiredSigners,
    );
    if (this.peerSignatureVerifier && link.peer_chain_id && link.peer_account) {
      await this.verifyPeerActSignerKeys({
        chainId: link.peer_chain_id,
        account: link.peer_account,
        signatures: chainDoc.signatures as unknown as Array<Record<string, unknown>>,
        rpcUrlHint: link.peer_rpc_url ?? undefined,
      });
    }

    try {
      await this.transactIntercoopAction(IntercoopContract.Actions.Reconcile.actionName, {
        coopname: config.coopname,
        edge_key: edgeKey,
        expected_ledger_hash: currentHash,
        reconcile_act_hash: chainDoc.hash,
        reconcile_act: chainDoc as unknown as IntercoopContract.Actions.Reconcile.IReconcile['reconcile_act'],
      } satisfies IntercoopContract.Actions.Reconcile.IReconcile);
    } catch (error: unknown) {
      if (this.isLedgerHashMismatchError(error)) {
        await this.safeRegisterChainHashMismatch(
          link,
          BigInt(link.ledger_seq ?? '0'),
          currentHash,
          'unknown',
        );
      }
      throw error;
    }

    return this.completeFinalizedPeriod(link, period, currentHash);
  }

  private async requireReconciliationWithAct(
    edgeKey: string,
    periodId: string,
  ): Promise<IntercoopReconciliationItem> {
    const period = await this.reconciliationRepo.findByEdgeAndPeriod(edgeKey, periodId);
    if (!period || !period.reconcile_act_hash) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_RECONCILE_REQUIRED,
        `Reconciliation period "${periodId}" with signed act not found for edge ${edgeKey}`,
        { retryable: false },
      );
    }
    return period;
  }

  private async completeFinalizedPeriod(
    link: IntercoopLinkDomainEntity,
    period: IntercoopReconciliationItem,
    currentHash: string,
  ): Promise<FinalizeReconciliationResult> {
    const edgeKey = String(link.edge_key).toLowerCase();
    const actHash = period.reconcile_act_hash as string;
    if (BigInt(period.to_seq) > 0n) {
      await this.ledgerEntryRepo.assignPeriod(edgeKey, BigInt(period.from_seq), BigInt(period.to_seq), period.period_id);
    }

    const precision = this.resolveEdgePrecision(link);
    const isZeroNet = parseDecimalToMinorUnits(period.net_amount, precision) === 0n;
    const nextStatus = isZeroNet
      ? IntercoopReconciliationStatus.SETTLED
      : IntercoopReconciliationStatus.RECONCILED;
    const closedAt = new Date();

    await this.reconciliationRepo.updateStatus(period.id, nextStatus, {
      reconcile_act_hash: actHash,
      ...(isZeroNet ? { settled_at: closedAt } : {}),
    });

    await this.dispatchPeriodClosedHooks(link, period.period_id, actHash, currentHash, closedAt);

    const outMinor = parseDecimalToMinorUnits(period.outbound_total, precision);
    const inMinor = parseDecimalToMinorUnits(period.inbound_total, precision);
    const offsetMinor = outMinor <= inMinor ? outMinor : inMinor;

    return {
      reconciliation: {
        ...period,
        status: nextStatus,
        ...(isZeroNet ? { settled_at: closedAt } : {}),
        updated_at: closedAt,
      },
      edge_key: edgeKey,
      period_id: period.period_id,
      reconcile_act_hash: actHash,
      offset_amount: formatMinorUnitsToDecimal(offsetMinor, precision),
      net_amount: period.net_amount,
      unit: period.unit,
    };
  }

  /**
   * Ручная фиксация реквизитов исходящего банковского погашения (`OUTBOUND`) или
   * подтверждение поступления банковского платежа от партнёра (`INBOUND`)
   * с проведением `intercoop::settle` в цепи и обнулением сальдо периода (FR32).
   */
  async recordBankSettlement(input: RecordBankSettlementInput): Promise<RecordBankSettlementResult> {
    assertNoPersonalData(input, 'clearing.recordBankSettlement');
    const edgeKey = this.normalizeHex64(input.edgeKey, IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND, 'edgeKey');
    const reference = this.requireNonEmptyReference(input.settlementReference);

    const link = await this.requireWritableLink(edgeKey);
    await this.assertNoIntegrityMismatch(edgeKey);
    const period = await this.requireSettleablePeriod(edgeKey, input.periodId);

    const validated = this.validateSettlementAmount(link, period, input, edgeKey);
    const settlementHash = fastSha256Hex(
      canonicalJcs({
        amount: validated.assetStr,
        direction: input.direction,
        edge_key: edgeKey,
        period_id: input.periodId,
        settlement_reference: reference,
      }),
    );

    await this.transactIntercoopAction(IntercoopContract.Actions.Settle.actionName, {
      coopname: config.coopname,
      edge_key: edgeKey,
      direction: validated.isOutbound
        ? IntercoopContract.ObligationDirection.OUTBOUND
        : IntercoopContract.ObligationDirection.INBOUND,
      amount: validated.assetStr,
      settlement_hash: settlementHash,
    } satisfies IntercoopContract.Actions.Settle.ISettle);

    const nextStatus = this.resolveSettledStatus(period, validated);
    await this.reconciliationRepo.updateStatus(period.id, nextStatus, {
      settlement_reference: reference,
      ...(nextStatus === IntercoopReconciliationStatus.SETTLED ? { settled_at: new Date() } : {}),
    });

    return { edge_key: edgeKey, period_id: input.periodId, settlement_hash: settlementHash, status: nextStatus };
  }

  private requireNonEmptyReference(raw: string): string {
    const reference = raw.trim();
    if (!reference) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'Bank settlement reference is required',
        { retryable: false },
      );
    }
    return reference;
  }

  private async requireSettleablePeriod(
    edgeKey: string,
    periodId: string,
  ): Promise<IntercoopReconciliationItem> {
    const period = await this.reconciliationRepo.findByEdgeAndPeriod(edgeKey, periodId);
    if (!period || period.status !== IntercoopReconciliationStatus.RECONCILED) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_RECONCILE_REQUIRED,
        `Period "${periodId}" must be reconciled and not yet settled before settlement (status ${period?.status ?? 'missing'})`,
        { retryable: false },
      );
    }
    return period;
  }

  private validateSettlementAmount(
    link: IntercoopLinkDomainEntity,
    period: IntercoopReconciliationItem,
    input: RecordBankSettlementInput,
    edgeKey: string,
  ) {
    const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
    const unit = limitParsed.unit || period.unit || input.amount.unit.toUpperCase();
    const precision = limitParsed.unit ? limitParsed.precision : DEFAULT_PRECISION;
    this.assertCurrencyMatchesEdge(input.amount.unit, unit);

    const amountMinor = this.requirePositiveMinorAmount(input.amount.amount, precision, 'Settlement amount must be positive');
    this.assertSettlementDirectionMatchesPeriod(link, period, input, edgeKey);
    const isOutbound = input.direction === IntercoopObligationDirection.OUTBOUND;
    const balanceMinor = parseAssetToMinorUnits(isOutbound ? link.outbound_balance : link.inbound_balance).minor;
    if (amountMinor > balanceMinor) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_SETTLE_AMOUNT_EXCEEDS_BALANCE,
        `Settlement amount exceeds current ${input.direction} balance on edge ${edgeKey}`,
        { retryable: false },
      );
    }

    return {
      precision,
      amountMinor,
      balanceMinor,
      isOutbound,
      assetStr: formatMoneyAmountToAsset({ amount: input.amount.amount, unit }, precision),
    };
  }

  private assertSettlementDirectionMatchesPeriod(
    link: IntercoopLinkDomainEntity,
    period: IntercoopReconciliationItem,
    input: RecordBankSettlementInput,
    edgeKey: string,
  ): void {
    const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
    const precision = limitParsed.unit ? limitParsed.precision : DEFAULT_PRECISION;
    const outboundMinor = parseDecimalToMinorUnits(period.outbound_total, precision);
    const inboundMinor = parseDecimalToMinorUnits(period.inbound_total, precision);
    const netDirection =
      outboundMinor === inboundMinor
        ? null
        : outboundMinor > inboundMinor
          ? IntercoopObligationDirection.OUTBOUND
          : IntercoopObligationDirection.INBOUND;
    if (netDirection === null || input.direction !== netDirection) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Bank settlement direction must match period net direction (${netDirection ?? 'none'})`,
        { retryable: false, params: { edge_key: edgeKey, period_id: period.period_id } },
      );
    }
  }

  private resolveSettledStatus(
    period: IntercoopReconciliationItem,
    validated: { precision: number; amountMinor: bigint; balanceMinor: bigint },
  ): IntercoopReconciliationStatus {
    const periodNetMinor = parseDecimalToMinorUnits(period.net_amount, validated.precision);
    return validated.amountMinor >= periodNetMinor || validated.balanceMinor - validated.amountMinor === 0n
      ? IntercoopReconciliationStatus.SETTLED
      : IntercoopReconciliationStatus.RECONCILED;
  }

  /**
   * Плановый cron `tickdecay` (NFR14):
   * обрабатывает строго ОДНО активное ребро за вызов с самым старым `decay_updated_at`,
   * распределяя нагрузку во времени без пакетных циклов в контракте.
   */
  @Cron('*/15 * * * *')
  async runScheduledTickDecay(nowMs = Date.now()): Promise<TickDecayCronResult> {
    if (!config.intercoop.enabled) return { ticked: false };

    const activeLinks = await this.linkRepo.findByStatuses(config.coopname, [
      IntercoopLinkStatus.ACTIVE,
    ]);

    const cutoffMs = nowMs - TICK_DECAY_MIN_INTERVAL_SEC * 1000;
    const candidates = activeLinks
      .filter((link) => {
        if (link.present === false || !link.edge_key) return false;
        const vol = BigInt(link.decayed_clearing_vol ?? '0');
        if (vol <= 0n) return false;
        const updatedMs = parseTimestampMs(link.decay_updated_at) ?? 0;
        return updatedMs <= cutoffMs;
      })
      .sort((a, b) => {
        const aTime = parseTimestampMs(a.decay_updated_at) ?? 0;
        const bTime = parseTimestampMs(b.decay_updated_at) ?? 0;
        if (aTime !== bTime) return aTime - bTime;
        return String(a.edge_key).localeCompare(String(b.edge_key));
      });

    if (candidates.length === 0) return { ticked: false };

    const selected = candidates[0];
    const edgeKey = String(selected.edge_key).toLowerCase();
    await this.transactIntercoopAction(IntercoopContract.Actions.TickDecay.actionName, {
      coopname: config.coopname,
      edge_key: edgeKey,
    } satisfies IntercoopContract.Actions.TickDecay.ITickDecay);

    return { ticked: true, edge_key: edgeKey };
  }

  /**
   * Вычисляет симметричный бегущий хэш `H_n` с абсолютными `debtor`/`creditor`,
   * побитово совпадающий с `Intercoop::build_obligation_jcs` + `Intercoop::next_ledger_hash`
   * в смарт-контракте `intercoop`.
   */
  computeExpectedObligationHash(params: {
    prevHash: string;
    amountAsset: string;
    app: string;
    direction: IntercoopObligationDirection;
    peerChainId: string;
    peerAccount: string;
    docHash: string;
    opRef: string;
    seq: bigint;
  }): string {
    const localChainId = config.blockchain.id.toLowerCase();
    const localCoop = config.coopname.toLowerCase();
    const isOutbound = params.direction === IntercoopObligationDirection.OUTBOUND;

    const debtorChainId = isOutbound ? localChainId : params.peerChainId.toLowerCase();
    const debtorAccount = isOutbound ? localCoop : params.peerAccount.toLowerCase();
    const creditorChainId = isOutbound ? params.peerChainId.toLowerCase() : localChainId;
    const creditorAccount = isOutbound ? params.peerAccount.toLowerCase() : localCoop;

    const jcs = buildObligationJcs({
      amount: params.amountAsset,
      app: params.app,
      creditor_chain_id: creditorChainId,
      creditor_account: creditorAccount,
      debtor_chain_id: debtorChainId,
      debtor_account: debtorAccount,
      doc_hash: params.docHash,
      op_ref: params.opRef,
      seq: params.seq,
    });
    return nextLedgerHash(params.prevHash, jcs);
  }

  private async verifyRunningHashWithPeer(params: {
    link: IntercoopLinkDomainEntity;
    seq: bigint;
    expectedChainHash: string;
    opRef: string;
    docHash: string;
    amount: MoneyAmount;
    localDirection: IntercoopObligationDirection;
    app: string;
  }): Promise<void> {
    if (!params.link.endpoint_url) return;

    const response = await this.sendClearingConfirmRequest(params);
    if (!response) return;

    const peerHash = String(response.ledger_chain_hash ?? '').toLowerCase();
    if (response.matched && peerHash === params.expectedChainHash) return;

    await this.registerIntegrityMismatch(params.link, params.seq, params.expectedChainHash, peerHash);
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
      `Step-by-step ledger hash mismatch with peer ${params.link.peer_account} at seq ${params.seq}: local=${params.expectedChainHash}, peer=${peerHash}`,
      {
        retryable: false,
        params: {
          edge_key: params.link.edge_key,
          seq: params.seq.toString(),
          local_hash: params.expectedChainHash,
          peer_hash: peerHash,
        },
      },
    );
  }

  private async sendClearingConfirmRequest(params: {
    link: IntercoopLinkDomainEntity;
    seq: bigint;
    expectedChainHash: string;
    opRef: string;
    docHash: string;
    amount: MoneyAmount;
    localDirection: IntercoopObligationDirection;
    app: string;
  }): Promise<ClearingConfirmResponse | null> {
    const mirrorEdgeKey = edgeKeyOf(config.blockchain.id, config.coopname);
    const peerDirection =
      params.localDirection === IntercoopObligationDirection.OUTBOUND
        ? IntercoopObligationDirection.INBOUND
        : IntercoopObligationDirection.OUTBOUND;
    try {
      return await this.httpClient.requestJson<ClearingConfirmResponse>({
        baseUrl: params.link.endpoint_url as string,
        path: '/intercoop/clearing/confirm',
        method: 'POST',
        body: clearingConfirmRequestSchema.parse({
          edge_key: mirrorEdgeKey,
          seq: params.seq.toString(),
          ledger_chain_hash: params.expectedChainHash,
          op_ref: params.opRef,
          doc_hash: params.docHash,
          amount: params.amount,
          direction: peerDirection,
          app: params.app,
        }),
      });
    } catch (error: unknown) {
      return this.handleClearingConfirmError(error, params);
    }
  }

  private async handleClearingConfirmError(
    error: unknown,
    params: { link: IntercoopLinkDomainEntity; seq: bigint; expectedChainHash: string },
  ): Promise<null> {
    if (error instanceof IntercoopError && error.code === IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH) {
      await this.registerIntegrityMismatch(
        params.link,
        params.seq,
        params.expectedChainHash,
        String(error.params?.peer_hash ?? 'unknown'),
      );
      throw error;
    }
    if (error instanceof IntercoopError && error.code === IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE) {
      this.logger.warn(
        `Peer ${params.link.peer_account} unreachable for step-by-step H_n confirm (seq=${params.seq}): ${error.message}`,
      );
      return null;
    }
    throw error;
  }

  private async resolveLocalHashForConfirm(
    link: IntercoopLinkDomainEntity,
    body: z.infer<typeof clearingConfirmRequestSchema>,
    incomingSeq: bigint,
  ): Promise<{ localHash: string; payloadMismatch: boolean }> {
    const edgeKey = String(link.edge_key).toLowerCase();
    const storedEntry = await this.ledgerEntryRepo.findByEdgeAndSeq(edgeKey, incomingSeq);
    if (storedEntry) {
      return {
        localHash: storedEntry.ledger_chain_hash.toLowerCase(),
        payloadMismatch: !this.confirmPayloadMatchesEntry(storedEntry, body),
      };
    }

    const currentSeq = BigInt(link.ledger_seq ?? '0');
    const currentHash = (link.ledger_chain_hash || GENESIS_LEDGER_HASH).toLowerCase();
    if (incomingSeq === currentSeq) {
      return { localHash: currentHash, payloadMismatch: false };
    }

    if (incomingSeq === currentSeq + 1n) {
      return this.computeNextStepHashForConfirm(link, body, incomingSeq, currentHash);
    }

    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_LEDGER_SEQ_MISMATCH,
      `Clearing confirm seq ${incomingSeq.toString()} is out of order (local seq ${currentSeq.toString()})`,
      { retryable: true, params: { edge_key: edgeKey, expected_seq: currentSeq.toString(), incoming_seq: incomingSeq.toString() } },
    );
  }

  private computeNextStepHashForConfirm(
    link: IntercoopLinkDomainEntity,
    body: z.infer<typeof clearingConfirmRequestSchema>,
    incomingSeq: bigint,
    currentHash: string,
  ): { localHash: string; payloadMismatch: boolean } {
    const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
    const precision = limitParsed.unit ? limitParsed.precision : DEFAULT_PRECISION;
    const payloadMismatch = this.hasConfirmStepPayloadMismatch(link, body, limitParsed.unit, precision);
    const localHash = this.computeExpectedObligationHash({
      prevHash: currentHash,
      amountAsset: formatMoneyAmountToAsset(body.amount, precision),
      app: body.app,
      direction: body.direction,
      peerChainId: link.peer_chain_id ?? '',
      peerAccount: link.peer_account ?? '',
      docHash: body.doc_hash,
      opRef: body.op_ref,
      seq: incomingSeq,
    });
    return { localHash, payloadMismatch };
  }

  private hasConfirmStepPayloadMismatch(
    link: IntercoopLinkDomainEntity,
    body: z.infer<typeof clearingConfirmRequestSchema>,
    edgeUnit: string,
    precision: number,
  ): boolean {
    if (edgeUnit && body.amount.unit.trim().toUpperCase() !== edgeUnit) return true;
    if (!(link.enabled_apps ?? []).includes(body.app)) return true;
    return parseDecimalToMinorUnits(body.amount.amount, precision) <= 0n;
  }

  private confirmPayloadMatchesEntry(
    entry: IntercoopLedgerEntryItem,
    body: z.infer<typeof clearingConfirmRequestSchema>,
  ): boolean {
    if (entry.op_ref.toLowerCase() !== body.op_ref.toLowerCase()) return false;
    if (entry.doc_hash.toLowerCase() !== body.doc_hash.toLowerCase()) return false;
    if (entry.app.toLowerCase() !== body.app.toLowerCase()) return false;
    if (entry.direction !== body.direction) return false;
    const storedMoney = parseAssetToMinorUnits(`${entry.amount} ${entry.unit}`);
    const bodyAsset = parseAssetToMinorUnits(formatMoneyAmountToAsset(body.amount, storedMoney.precision));
    return storedMoney.unit === bodyAsset.unit && storedMoney.minor === bodyAsset.minor;
  }

  /**
   * Немедленная регистрация расхождения целостности книги обязательств (`NFR7`):
   * 1. Пишет/обновляет запись `MISMATCH` в `intercoop_reconciliations` (блокирует закрытие периода).
   * 2. Уведомляет бухгалтера и председателя через `NOTIFICATION_PORT`.
   * 3. Переводит ребро в `degraded` с причиной `INTERCOOP_LEDGER_HASH_MISMATCH` и
   *    эмитит `INTERCOOP_LINK_CHANGED_EVENT` (рассылка `LinkStateAnnouncement` + `onClearingEvent`).
   */
  async registerIntegrityMismatch(
    link: IntercoopLinkDomainEntity,
    seq: bigint,
    localHash: string,
    peerHash: string,
  ): Promise<void> {
    const edgeKey = String(link.edge_key).toLowerCase();
    const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
    const unit = limitParsed.unit || 'RUB';
    const mismatchPeriodId = `mismatch-${seq.toString()}`;

    await this.reconciliationRepo.upsertPeriod({
      edge_key: edgeKey,
      period_id: mismatchPeriodId,
      status: IntercoopReconciliationStatus.MISMATCH,
      from_seq: seq.toString(),
      to_seq: seq.toString(),
      expected_ledger_hash: localHash.toLowerCase(),
      reconcile_act_hash: null,
      outbound_total: '0.0000',
      inbound_total: '0.0000',
      net_amount: '0.0000',
      unit,
      settlement_reference: `peer_hash:${peerHash.toLowerCase()}`,
      settled_at: null,
    });

    await this.linkRepo.updateOffchainMeta(edgeKey, {
      degraded_reason: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
    });
    this.metrics?.recordVerifyFailure(
      link.peer_account ?? edgeKey,
      IntercoopVerifyFailureKind.LEDGER_HASH,
      IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
      { edge_key: edgeKey, seq: seq.toString() },
    );

    if (link.status === IntercoopLinkStatus.ACTIVE) {
      await this.tryMarkDegradedOnChain(link, IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH);
    }

    await this.notifyIntegrityMismatch({
      peer: link.peer_account ?? edgeKey,
      edgeKey,
      seq: seq.toString(),
      localHash,
      peerHash,
    });

    this.logger.error(
      `INTERCOOP_LEDGER_HASH_MISMATCH registered on edge ${edgeKey} (seq=${seq}, local=${localHash}, peer=${peerHash})`,
    );
  }

  private async tryMarkDegradedOnChain(
    link: IntercoopLinkDomainEntity,
    reasonCode: IntercoopErrorCode,
  ): Promise<void> {
    const edgeKey = String(link.edge_key).toLowerCase();
    try {
      await this.transactIntercoopAction(IntercoopContract.Actions.SetDegraded.actionName, {
        coopname: config.coopname,
        edge_key: edgeKey,
        degraded: true,
        reason_code: reasonCode,
      } satisfies IntercoopContract.Actions.SetDegraded.ISetDegraded);

      this.eventEmitter?.emit(INTERCOOP_LINK_CHANGED_EVENT, {
        coopname: config.coopname,
        edge_key: edgeKey,
        previous_status: link.status,
        status: IntercoopLinkStatus.DEGRADED,
        reason_code: reasonCode,
        enabled_apps: link.enabled_apps ?? [],
        changed_at: new Date().toISOString(),
      } satisfies IntercoopLinkChangedEvent);
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to mark edge ${edgeKey} degraded after hash mismatch: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async notifyIntegrityMismatch(params: {
    peer: string;
    edgeKey: string;
    seq: string;
    localHash: string;
    peerHash: string;
  }): Promise<void> {
    if (!this.notifications) return;
    try {
      const recipients = await this.collectIntegrityAlertRecipients();
      if (recipients.length === 0) return;

      await this.notifications.notify({
        coopname: config.coopname,
        workflowId: Workflows.IntercoopLinkStatus.id,
        to: recipients,
        payload: {
          peer: params.peer,
          reasonCode: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
          recovered: false,
          time: new Date().toISOString(),
          url: `${config.frontend_url}/${config.coopname}/federation/clearing`,
        },
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to notify chairman/accountant about ledger hash mismatch on ${params.edgeKey}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async collectIntegrityAlertRecipients(): Promise<
    Array<{ subscriberId: string; email?: string; username: string }>
  > {
    const baseUsers = await this.userRepo.findByRoles(ALERT_ROLES);
    const byUsername = new Map(baseUsers.map((user) => [user.username, user]));
    const assignedAccountants = await this.loadAssignedAccountantUsers(byUsername);
    const allUsers = [...byUsername.values(), ...assignedAccountants];
    const seenSubscribers = new Set<string>();
    const recipients: Array<{ subscriberId: string; email?: string; username: string }> = [];

    for (const user of allUsers) {
      if (!user.subscriber_id || seenSubscribers.has(user.subscriber_id)) continue;
      seenSubscribers.add(user.subscriber_id);
      recipients.push({
        subscriberId: user.subscriber_id,
        email: user.is_email_verified ? user.email : undefined,
        username: user.username,
      });
    }
    return recipients;
  }

  private async loadAssignedAccountantUsers(
    alreadyLoaded: ReadonlyMap<string, unknown>,
  ) {
    if (!this.roleAssignmentRepo) return [];
    const active = await this.roleAssignmentRepo.findActive(config.coopname);
    const usernames = [
      ...new Set(
        active
          .filter((row) => row.role === 'accountant' && !alreadyLoaded.has(row.username))
          .map((row) => row.username),
      ),
    ];
    const loaded = await Promise.all(
      usernames.map((username) => this.userRepo.findByUsername(username)),
    );
    return loaded.filter((user): user is NonNullable<typeof user> => user !== null);
  }

  private async dispatchPeriodClosedHooks(
    link: IntercoopLinkDomainEntity,
    periodId: string,
    reconcileActHash: string,
    ledgerChainHash: string,
    closedAt: Date,
  ): Promise<void> {
    if (!this.hooksDispatcher || !link.edge_key || !link.peer_chain_id || !link.peer_account) return;
    const apps = link.enabled_apps ?? [];
    for (const app of apps) {
      try {
        await this.hooksDispatcher.dispatchClearingEvent(app, {
          kind: 'periodClosed',
          edge_key: link.edge_key.toLowerCase(),
          peer: {
            chain_id: link.peer_chain_id.toLowerCase(),
            account: link.peer_account.toLowerCase(),
          },
          period_id: periodId,
          reconcile_act_hash: reconcileActHash.toLowerCase(),
          ledger_chain_hash: ledgerChainHash.toLowerCase(),
          closed_at: closedAt.toISOString(),
        });
      } catch (error: unknown) {
        this.logger.warn(
          `Failed to dispatch periodClosed hook to app "${app}" for edge ${link.edge_key}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async submitRecordOblg(
    data: Omit<IntercoopContract.Actions.RecordOblg.IRecordOblg, 'coopname'>,
  ): Promise<string | null> {
    return this.transactIntercoopAction(IntercoopContract.Actions.RecordOblg.actionName, {
      coopname: config.coopname,
      ...data,
    } satisfies IntercoopContract.Actions.RecordOblg.IRecordOblg);
  }

  private resolveEdgePrecision(link: IntercoopLinkDomainEntity): number {
    const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
    return limitParsed.unit ? limitParsed.precision : DEFAULT_PRECISION;
  }

  private isLedgerHashMismatchError(error: unknown): boolean {
    return (
      error instanceof IntercoopError &&
      error.code === IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH
    );
  }

  private async safeRegisterChainHashMismatch(
    link: IntercoopLinkDomainEntity,
    seq: bigint,
    localHash: string,
    peerHash: string,
  ): Promise<void> {
    try {
      await this.registerIntegrityMismatch(link, seq, localHash, peerHash);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to register chain ledger hash mismatch for edge ${link.edge_key}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async transactIntercoopAction(
    actionName: string,
    data: Record<string, unknown>,
  ): Promise<string | null> {
    const wif = await this.vault.getWif(config.coopname, wifPermissions.Active);
    if (!wif) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
        `Missing active WIF in vault for ${config.coopname}`,
        { retryable: false },
      );
    }

    try {
      this.blockchain.initialize(config.coopname, wif);
      const tx = await this.blockchain.transact({
        account: IntercoopContract.contractName.production,
        name: actionName,
        authorization: [{ actor: config.coopname, permission: 'active' }],
        data,
      });
      const txId = (tx as { transaction_id?: unknown; resolved?: { transaction?: { id?: unknown } } } | null)
        ?.transaction_id;
      return typeof txId === 'string' && txId.length > 0 ? txId : null;
    } catch (error: unknown) {
      throw mapChainErrorToIntercoopError(error, `intercoop::${actionName} failed`);
    }
  }

  private validateRecordObligationInput(input: RecordObligationInput): void {
    if (!eosioNameSchema.safeParse(input.app).success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_APP_INVALID,
        `Invalid app name: "${input.app}"`,
        { retryable: false },
      );
    }
    if (
      input.direction !== IntercoopObligationDirection.OUTBOUND &&
      input.direction !== IntercoopObligationDirection.INBOUND
    ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_DIRECTION,
        `Invalid obligation direction: "${String(input.direction)}"`,
        { retryable: false },
      );
    }
    if (!moneyAmountSchema.safeParse(input.amount).success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT,
        'Invalid obligation money amount format',
        { retryable: false },
      );
    }
    if (!hex64Schema.safeParse(input.op_ref).success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_OP_REF,
        'Invalid op_ref (expected 64-char hex)',
        { retryable: false },
      );
    }
    if (!hex64Schema.safeParse(input.doc_hash).success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH,
        'Invalid doc_hash (expected 64-char hex)',
        { retryable: false },
      );
    }
  }

  private async requireLink(edgeKey: string): Promise<IntercoopLinkDomainEntity> {
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    if (!link || link.present === false) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND,
        `Federation link ${edgeKey} not found`,
        { retryable: false },
      );
    }
    return link;
  }

  private async requireWritableLink(edgeKey: string): Promise<IntercoopLinkDomainEntity> {
    const link = await this.requireLink(edgeKey);
    if (link.status === IntercoopLinkStatus.PROPOSED || link.status === IntercoopLinkStatus.CLOSED) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS,
        `Clearing operation is forbidden for link in status ${link.status}`,
        { retryable: false, params: { status: link.status } },
      );
    }
    return link;
  }

  private assertAppEnabledOnLink(link: IntercoopLinkDomainEntity, app: string): void {
    if (!(link.enabled_apps ?? []).includes(app)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        `App "${app}" is not enabled on edge ${link.edge_key}`,
        { retryable: false, params: { app, edge_key: link.edge_key } },
      );
    }
  }

  private async assertNoIntegrityMismatch(edgeKey: string): Promise<void> {
    const hasMismatch = await this.reconciliationRepo.hasUnresolvedMismatch(edgeKey);
    if (hasMismatch) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
        `Edge ${edgeKey} has unresolved ledger hash mismatch — period closure and new writes are blocked`,
        { retryable: false, params: { edge_key: edgeKey } },
      );
    }
  }

  private assertEdgeKeyMatchesPeer(peer: AuthenticatedIntercoopPeer, edgeKey: string): void {
    if (edgeKey.trim().toLowerCase() !== peer.edge_key) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PEER,
        'Payload edge_key does not match authenticated peer edge_key',
        { retryable: false },
      );
    }
  }

  private normalizeHex64(raw: string, code: IntercoopErrorCode, field: string): string {
    const clean = String(raw ?? '').trim().toLowerCase();
    if (!hex64Schema.safeParse(clean).success) {
      throw new IntercoopError(code, `Invalid 64-char hex in ${field}`, { retryable: false });
    }
    return clean;
  }

  private renderReconciliationActHtml(periodId: string, breakdown: ClearingPeriodBreakdown): string {
    const modeLabel =
      breakdown.limit_mode === IntercoopClearingLimitMode.PREPAYMENT
        // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
        ? 'Режим предоплаты (лимит открытого сальдо 0, расчёты через главный паевой кошелёк w.wal.share)'
        // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
        : `Клиринговый режим (лимит открытого сальдо ${breakdown.open_balance_limit} ${breakdown.unit}, двусторонний зачёт встречных обязательств)`;

    const appRows = breakdown.by_app
      .map(
        (group) =>
          `<tr><td>${this.escapeHtml(group.app)}</td><td>${group.count}</td><td>${this.escapeHtml(group.outbound_total)} ${this.escapeHtml(breakdown.unit)}</td><td>${this.escapeHtml(group.inbound_total)} ${this.escapeHtml(breakdown.unit)}</td></tr>`,
      )
      .join('');

    const entryRows = breakdown.by_app
      .flatMap((group) => group.entries)
      .sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : BigInt(a.seq) > BigInt(b.seq) ? 1 : 0))
      .map(
        (entry) =>
          `<tr><td>${this.escapeHtml(entry.seq)}</td><td>${this.escapeHtml(entry.app)}</td><td>${this.escapeHtml(entry.direction)}</td><td>${this.escapeHtml(entry.amount)} ${this.escapeHtml(entry.unit)}</td><td>${this.escapeHtml(entry.doc_hash)}</td></tr>`,
      )
      .join('');

    return [
      '<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">',
      // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
      `<title>Акт сверки и зачёта обязательств (${this.escapeHtml(periodId)})</title></head><body>`,
      // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
      `<h1>Единый двусторонний Акт сверки и документ зачёта обязательств</h1>`,
      // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
      `<p>Период: ${this.escapeHtml(periodId)}; Кооператив: ${this.escapeHtml(config.coopname)}; Партнёр: ${this.escapeHtml(breakdown.peer_account)} (${this.escapeHtml(breakdown.peer_chain_id)})</p>`,
      // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
      `<p>Ребро: ${this.escapeHtml(breakdown.edge_key)}; Записи книги: ${this.escapeHtml(breakdown.from_seq)}–${this.escapeHtml(breakdown.to_seq)}; Контрольный хэш H_n: ${this.escapeHtml(breakdown.ledger_chain_hash)}</p>`,
      // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
      `<p>Режим расчётов: ${this.escapeHtml(modeLabel)}</p>`,
      // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
      `<p>Исходящие обязательства: ${this.escapeHtml(breakdown.outbound_total)} ${this.escapeHtml(breakdown.unit)}; Входящие обязательства: ${this.escapeHtml(breakdown.inbound_total)} ${this.escapeHtml(breakdown.unit)}; Взаимозачёт: ${this.escapeHtml(breakdown.offset_amount)} ${this.escapeHtml(breakdown.unit)}; Нетто-сальдо: ${this.escapeHtml(breakdown.net_amount)} ${this.escapeHtml(breakdown.unit)}</p>`,
      // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
      `<h2>Итоги по приложениям</h2><table><thead><tr><th>Приложение</th><th>Операций</th><th>Исходящие</th><th>Входящие</th></tr></thead><tbody>${appRows}</tbody></table>`,
      // i18n-ignore: юридический шаблон двустороннего Акта сверки (Фаза 1)
      `<h2>Построчная расшифровка</h2><table><thead><tr><th>Seq</th><th>Приложение</th><th>Направление</th><th>Сумма</th><th>Хэш первичного документа</th></tr></thead><tbody>${entryRows}</tbody></table>`,
      '</body></html>',
    ].join('');
  }

  private escapeHtml(value: string): string {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
