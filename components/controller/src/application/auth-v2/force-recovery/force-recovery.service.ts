import { randomUUID } from 'node:crypto';
import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import config from '~/config/config';
import {
  FORCE_RECOVERY_CONSENT_NOTIFIER,
  FORCE_RECOVERY_CONSENT_STORE,
  type IForceRecoveryConsentNotifier,
  type IForceRecoveryConsentStore,
} from '~/domain/auth-v2/ports/force-recovery-consent.port';
import {
  FORCE_RECOVERY_ASSEMBLY_PORT,
  type ForceRecoveryAssemblyDecision,
  type IForceRecoveryAssemblyVerifier,
} from '~/domain/auth-v2/ports/force-recovery-assembly.port';
import {
  RECOVERY_STRATEGY_REPOSITORY,
  type IRecoveryStrategyRepository,
} from '~/domain/auth-v2/ports/recovery-strategy.port';
import { USER_DOMAIN_SERVICE, type UserDomainService } from '~/domain/user/services/user-domain.service';
import { DEFAULT_RECOVERY_STRATEGY, RecoveryStrategy } from '~/domain/auth-v2/recovery-strategy/recovery-strategy.types';
import { AuditService } from '../audit/audit.service';
import { AccountTwoFactorResetService } from '../account-security/account-two-factor-reset.service';
import { KeyRevocationService } from '../key-revocation/key-revocation.service';
import { RecoveryService } from '../recovery/recovery.service';
import { t } from '~/i18n';

/** TTL consent-токена (magic-link пайщику) и отметки согласия. */
export const FORCE_RECOVERY_CONSENT_TTL_SEC = 24 * 60 * 60;
export const FORCE_RECOVERY_GRANTED_TTL_SEC = 60 * 60;

/** Чем подтверждено согласие на force-recovery. */
export enum ForceRecoveryConsentVia {
  ParticipantMagicLink = 'participant_magic_link',
  AssemblyDecision = 'assembly_decision',
}

/** Внутренняя причина отказа (для лога/аудита; наружу — единый force_recovery_denied). */
enum ForceRecoveryDenialReason {
  NoConsent = 'no_consent',
  AssemblyDecisionInvalid = 'assembly_decision_invalid',
  CouncilApprovalMissing = 'council_approval_missing',
}

export interface ForceRecoveryAuthorizeInput {
  targetId: string;
  initiatorId: string;
  /** (б) ссылка на blockchain-anchored решение собрания — tx_id в COOPOS. */
  assemblyDecisionTxId?: string;
  ip?: string | null;
}

export interface ForceRecoveryAuthorization {
  authorized: true;
  consentVia: ForceRecoveryConsentVia;
  triggeredBy: 'chairman';
}

/** EOSIO/COOPOS transaction_id — 64 hex-символа. */
const TX_ID_RE = /^[0-9a-f]{64}$/i;

function normalizeTxId(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Упомянут ли пайщик в принятом вопросе собрания. Ищем имя аккаунта (или его почту)
 * отдельным словом: решение собрания — свободный текст, но без имени пайщика оно
 * ничего не говорит о том, кого именно восстанавливаем.
 */
function decisionMentionsUser(decision: ForceRecoveryAssemblyDecision, user: { username: string; email?: string | null }): boolean {
  const text = decision.acceptedQuestions
    .flatMap((question) => [question.title, question.decision, question.context])
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join('\n');
  if (!text) return false;
  const needles = [user.username, user.email ?? ''].map((value) => value.trim().toLowerCase()).filter(Boolean);
  return needles.some((needle) =>
    new RegExp(`(^|[^a-z0-9_])${escapeRegex(needle)}([^a-z0-9_]|$)`, 'i').test(text),
  );
}

/**
 * Force-recovery rules (Story 6.9): председатель не может сбросить доступ пайщика
 * единолично. Нужно согласие самого пайщика по magic-link ИЛИ решение общего собрания
 * (проверяется по цепи: действие `meet::newgdecision`, кворум и принятый вопрос с
 * упоминанием пайщика). Пайщику со стратегией «решение совета» председатель доступ
 * не сбрасывает вовсе. Любой отказ — `403 ForceRecoveryDenied` + audit.
 *
 * Успешная авторизация доводит сброс до конца: отзывает ключ и все сессии пайщика и
 * отправляет ему ссылку принудительного восстановления. Ссылка помечена forceRecovery —
 * подтверждение не спрашивает TOTP (доступ часто утрачен вместе с телефоном), а
 * финализация меняет ключ, пароль и vault и пишет в аудит `trigger: force_recovery`.
 */
@Injectable()
export class ForceRecoveryService {
  private readonly logger = new Logger(ForceRecoveryService.name);

  constructor(
    @Inject(FORCE_RECOVERY_CONSENT_STORE) private readonly consent: IForceRecoveryConsentStore,
    @Inject(FORCE_RECOVERY_CONSENT_NOTIFIER) private readonly notifier: IForceRecoveryConsentNotifier,
    @Inject(FORCE_RECOVERY_ASSEMBLY_PORT) private readonly assembly: IForceRecoveryAssemblyVerifier,
    @Inject(RECOVERY_STRATEGY_REPOSITORY) private readonly strategyRepo: IRecoveryStrategyRepository,
    @Inject(USER_DOMAIN_SERVICE) private readonly users: UserDomainService,
    private readonly keyRevocation: KeyRevocationService,
    private readonly recovery: RecoveryService,
    private readonly twoFactorReset: AccountTwoFactorResetService,
    private readonly audit: AuditService,
  ) {}

  /** Председатель запрашивает согласие пайщика — пайщику уходит magic-link (канал «а»). */
  async requestConsent(targetId: string, initiatorId: string, ip: string | null): Promise<void> {
    const user = await this.users.getUserByUsername(targetId);
    const token = randomUUID();
    await this.consent.issueRequest(token, { targetId: user.username, initiatorId }, FORCE_RECOVERY_CONSENT_TTL_SEC);
    await this.notifier.notifyConsentRequested({ targetId: user.username, initiatorId, token });
    await this.audit.record({
      event: 'ForceRecoveryConsentRequested',
      subjectId: user.username,
      actor: initiatorId,
      result: 'success',
      ip,
      context: { target_id: user.username, initiator_id: initiatorId },
    });
  }

  /** Пайщик подтверждает согласие кликом по magic-link. Без auth-guard (доступ мог быть утрачен). */
  async grantConsent(token: string, ip: string | null): Promise<{ targetId: string }> {
    const request = await this.consent.consumeRequest(token);
    if (!request) throw new ForbiddenException({ error: 'invalid_consent_token', error_description: t('authV2.forceRecoveryService.consentLinkInvalidMessage') });
    await this.consent.markGranted(request.targetId, request.initiatorId, FORCE_RECOVERY_GRANTED_TTL_SEC);
    await this.audit.record({
      event: 'ForceRecoveryConsentGranted',
      subjectId: request.targetId,
      actor: 'self',
      result: 'success',
      ip,
      context: { target_id: request.targetId, initiator_id: request.initiatorId },
    });
    return { targetId: request.targetId };
  }

  /** Гейт: разрешить force-recovery только при согласии (а)|решении собрания (б); затем выполнить сброс. */
  async authorize(input: ForceRecoveryAuthorizeInput): Promise<ForceRecoveryAuthorization> {
    const { targetId, initiatorId } = input;
    const user = await this.users.getUserByUsername(targetId);

    // Стратегия «решение совета»: доступ такому пайщику восстанавливает совет своим
    // порядком — единолично, пусть и с согласием пайщика, председатель его не сбрасывает.
    // Проверяем ДО расхода согласия: отказ не должен сжигать magic-link пайщика.
    const strategy = (await this.strategyRepo.get(user.id)) ?? DEFAULT_RECOVERY_STRATEGY;
    if (strategy === RecoveryStrategy.Council) {
      throw await this.deny(ForceRecoveryDenialReason.CouncilApprovalMissing, input);
    }

    const consentVia = await this.resolveConsentVia(input, user);

    // Сброс доводим до конца сразу: ссылка восстановления уходит пайщику, старый ключ и
    // сессии гасятся. Саму смену ключа/пароля/vault завершит confirm по этой ссылке
    // (вариант forceRecovery в токене не спрашивает TOTP и передаёт trigger force_recovery).
    const revocation = await this.completeReset(user, input);

    await this.audit.record({
      event: 'ForceRecoveryAuthorized',
      subjectId: user.username,
      actor: initiatorId,
      result: 'success',
      context: {
        target_id: user.username,
        initiator_id: initiatorId,
        triggered_by: 'chairman',
        consent_via: consentVia,
        assembly_decision_tx: normalizeTxId(input.assemblyDecisionTxId),
        recovery_link_sent: true,
        key_revoked: true,
        sessions_revoked: revocation.sessionsRevoked,
        two_factor_reset: revocation.twoFactorReset,
      },
    });
    this.logger.log(
      `force-recovery авторизован и сброшен: target=${user.username} via=${consentVia} sessions=${revocation.sessionsRevoked} totp_reset=${revocation.twoFactorReset}`,
    );
    return { authorized: true, consentVia, triggeredBy: 'chairman' };
  }

  /** Канал согласия: одноразовая отметка пайщика либо проверенное решение собрания. */
  private async resolveConsentVia(
    input: ForceRecoveryAuthorizeInput,
    user: { username: string; email: string },
  ): Promise<ForceRecoveryConsentVia> {
    if (await this.consent.consumeGranted(user.username, input.initiatorId)) {
      return ForceRecoveryConsentVia.ParticipantMagicLink;
    }
    const txId = normalizeTxId(input.assemblyDecisionTxId);
    if (!txId) throw await this.deny(ForceRecoveryDenialReason.NoConsent, input);
    if (!TX_ID_RE.test(txId)) throw await this.deny(ForceRecoveryDenialReason.NoConsent, input);

    const decision = await this.loadAssemblyDecision(txId);
    if (decision && this.isDecisionValid(decision, user)) return ForceRecoveryConsentVia.AssemblyDecision;
    throw await this.deny(ForceRecoveryDenialReason.AssemblyDecisionInvalid, input);
  }

  private async loadAssemblyDecision(txId: string): Promise<ForceRecoveryAssemblyDecision | null> {
    try {
      return await this.assembly.findByTransactionId(txId);
    } catch (e) {
      this.logger.warn(`force-recovery: решение собрания не прочитано (${txId}): ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  private isDecisionValid(
    decision: ForceRecoveryAssemblyDecision,
    user: { username: string; email: string },
  ): boolean {
    return (
      decision.coopname === config.coopname &&
      decision.quorumPassed &&
      decisionMentionsUser(decision, user)
    );
  }

  /** Выпустить ссылку восстановления и погасить старый ключ, сессии и TOTP пайщика. */
  private async completeReset(
    user: { id: string; username: string; email: string; subscriber_id: string },
    input: ForceRecoveryAuthorizeInput,
  ): Promise<{ sessionsRevoked: number; twoFactorReset: boolean }> {
    try {
      await this.recovery.issueForceRecoveryLink({
        id: user.id,
        username: user.username,
        email: user.email,
        subscriber_id: user.subscriber_id,
      });
      const revocation = await this.keyRevocation.revoke({
        targetId: user.username,
        subjectId: user.id,
        reason: 'force_recovery',
        chairmanId: input.initiatorId,
        ip: input.ip ?? null,
      });
      // Телефон с приложением-аутентификатором мог быть утрачен вместе с доступом:
      // без снятия TOTP пайщик после смены пароля всё равно упёрся бы в код при входе.
      const twoFactorReset = await this.twoFactorReset.resetByChairman(
        user.id,
        input.initiatorId,
        input.ip ?? null,
        'force_recovery',
      );
      return { sessionsRevoked: revocation.sessionsRevoked, twoFactorReset };
    } catch (error) {
      this.logger.error(`force-recovery: сброс не доведён (target=${user.username}): ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }

  private async deny(reason: ForceRecoveryDenialReason, input: ForceRecoveryAuthorizeInput): Promise<ForbiddenException> {
    await this.audit.record({
      event: 'ForceRecoveryDenied',
      subjectId: input.targetId,
      actor: input.initiatorId,
      result: 'failure',
      context: { target_id: input.targetId, initiator_id: input.initiatorId, reason },
    });
    this.logger.warn(`force-recovery отказан [${reason}]: target=${input.targetId} initiator=${input.initiatorId}`);
    return new ForbiddenException({
      error: 'force_recovery_denied',
      error_description: t('authV2.forceRecoveryService.consentOrDecisionRequiredMessage'),
    });
  }
}
